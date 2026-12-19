import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { User } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../common/crypto.service';
import { PrismaService } from '../common/prisma.service';
import { RegisterDto } from './auth.dto';

const ACCESS_TTL_S = 15 * 60;
const REFRESH_TTL_MS = 30 * 24 * 3600_000;
export const DELETION_GRACE_DAYS = 14;

@Injectable()
export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService, private readonly crypto: CryptoService,
    private readonly jwt: JwtService, private readonly audit: AuditService,
  ) {}

  async register(dto: RegisterDto, ip: string | null) {
    const email = dto.email.trim().toLowerCase();
    const passwordHash = await this.crypto.hashPassword(dto.password);
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { code: 'FREE' } });
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const u = await tx.user.create({
          data: { email, passwordHash, parentProfile: { create: { displayName: dto.displayName, guardianConfirmedAt: new Date() } } },
        });
        const family = await tx.familyAccount.create({
          data: { name: `${dto.displayName}'s family`, ownerId: u.id, members: { create: { userId: u.id, role: 'OWNER' } } },
        });
        if (plan) await tx.subscription.create({ data: { familyId: family.id, planId: plan.id, status: 'ACTIVE' } });
        return u;
      });
      await this.audit.record({ actorUserId: user.id, action: 'USER_REGISTERED', entity: 'users', entityId: user.id, ip });
      return this.issueTokens(user);
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException('An account with this email already exists');
      throw e;
    }
  }

  async login(emailRaw: string, password: string, ip: string | null) {
    const email = emailRaw.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    // always run a verification so response time does not reveal whether the email exists
    this.dummyHash ??= this.crypto.hashPassword('dummy-password-for-timing');
    const ok = await this.crypto.verifyPassword(user?.passwordHash ?? (await this.dummyHash), password);
    if (!user || !ok || user.status === 'SUSPENDED') {
      await this.audit.record({ action: 'LOGIN_FAILED', entity: 'users', metadata: { email }, ip });
      throw new UnauthorizedException('Invalid email or password');
    }
    await this.audit.record({ actorUserId: user.id, action: 'LOGIN', entity: 'users', entityId: user.id, ip });
    return this.issueTokens(user);
  }

  /** Refresh-token rotation with reuse detection: presenting a used token revokes the whole chain. */
  async refresh(token: string, ip: string | null) {
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: this.crypto.sha256(token) }, include: { user: true } });
    if (!row) throw new UnauthorizedException();
    if (row.revokedAt) {
      await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record({ actorUserId: row.userId, action: 'REFRESH_REUSE_DETECTED', entity: 'refresh_tokens', entityId: row.familyId, ip });
      throw new UnauthorizedException();
    }
    if (row.expiresAt <= new Date() || row.user.status === 'SUSPENDED') throw new UnauthorizedException();
    const next = await this.issueTokens(row.user, row.familyId);
    await this.prisma.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date(), replacedById: next.refreshTokenId } });
    const { refreshTokenId: _omit, ...pub } = next;
    return pub;
  }

  async logout(token: string) {
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: this.crypto.sha256(token) } });
    if (row) await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    return { ok: true };
  }

  async me(userId: string) {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId }, include: { parentProfile: true, memberships: { include: { family: true } } },
    });
    return {
      id: u.id, email: u.email, role: u.role, status: u.status, locale: u.locale, timezone: u.timezone, weeklySummary: u.weeklySummary, dailySummary: u.dailySummary, monthlySummary: u.monthlySummary, quietFromMinute: u.quietFromMinute, quietToMinute: u.quietToMinute,
      displayName: u.parentProfile?.displayName, deletionRequestedAt: u.deletionRequestedAt,
      families: u.memberships.map((m) => ({ id: m.familyId, name: m.family.name, role: m.role })),
    };
  }

  async updateProfile(userId: string, dto: { timezone?: string; locale?: string; weeklySummary?: boolean; dailySummary?: boolean; monthlySummary?: boolean; quietFromMinute?: number | null; quietToMinute?: number | null }) {
    if (dto.timezone) {
      try { new Intl.DateTimeFormat('en', { timeZone: dto.timezone }); } catch { throw new BadRequestException('Unknown timezone'); }
    }
    if ((dto.quietFromMinute === undefined) !== (dto.quietToMinute === undefined) || ((dto.quietFromMinute === null) !== (dto.quietToMinute === null))) {
      throw new BadRequestException('Send both quiet-hours times, or both as null to turn them off.');
    }
    await this.prisma.user.update({ where: { id: userId }, data: { timezone: dto.timezone, locale: dto.locale, weeklySummary: dto.weeklySummary, dailySummary: dto.dailySummary, monthlySummary: dto.monthlySummary, quietFromMinute: dto.quietFromMinute, quietToMinute: dto.quietToMinute } });
    return this.me(userId);
  }

  /** Starts the deletion grace period; data is purged by the retention job after DELETION_GRACE_DAYS. */
  async requestDeletion(userId: string, password: string, ip: string | null) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await this.crypto.verifyPassword(u.passwordHash, password))) throw new BadRequestException('Password is incorrect');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { status: 'PENDING_DELETION', deletionRequestedAt: new Date() } }),
      this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.audit.record({ actorUserId: userId, action: 'ACCOUNT_DELETION_REQUESTED', entity: 'users', entityId: userId, ip });
    return { ok: true, purgeAfterDays: DELETION_GRACE_DAYS };
  }

  async cancelDeletion(userId: string) {
    await this.prisma.user.updateMany({ where: { id: userId, status: 'PENDING_DELETION' }, data: { status: 'ACTIVE', deletionRequestedAt: null } });
    await this.audit.record({ actorUserId: userId, action: 'ACCOUNT_DELETION_CANCELLED', entity: 'users', entityId: userId });
    return { ok: true };
  }

  private async issueTokens(user: User, familyId: string = randomUUID()) {
    const accessToken = await this.jwt.signAsync({ sub: user.id, typ: 'user', role: user.role }, { expiresIn: ACCESS_TTL_S });
    const refreshToken = this.crypto.token(48);
    const row = await this.prisma.refreshToken.create({
      data: { userId: user.id, tokenHash: this.crypto.sha256(refreshToken), familyId, expiresAt: new Date(Date.now() + REFRESH_TTL_MS) },
    });
    return { accessToken, refreshToken, expiresIn: ACCESS_TTL_S, refreshTokenId: row.id };
  }
}
