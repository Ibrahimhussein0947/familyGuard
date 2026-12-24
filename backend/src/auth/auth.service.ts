import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { User } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../common/crypto.service';
import { PrismaService } from '../common/prisma.service';
import { GoogleLoginDto, RegisterDto } from './auth.dto';
import { GoogleVerifier } from './google.verifier';

const ACCESS_TTL_S = 15 * 60;
const REFRESH_TTL_MS = 30 * 24 * 3600_000;
export const DELETION_GRACE_DAYS = 14;

@Injectable()
export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService, private readonly crypto: CryptoService,
    private readonly jwt: JwtService, private readonly audit: AuditService, private readonly google: GoogleVerifier,
  ) {}

  async register(dto: RegisterDto, ip: string | null) {
    const email = dto.email.trim().toLowerCase();
    const passwordHash = await this.crypto.hashPassword(dto.password);
    const user = await this.createParentAccount({ email, passwordHash, displayName: dto.displayName });
    await this.audit.record({ actorUserId: user.id, action: 'USER_REGISTERED', entity: 'users', entityId: user.id, ip });
    return this.issueTokens(user);
  }

  /** New parent, their family and the free plan, in one transaction. The guardian declaration is recorded with a timestamp. */
  private async createParentAccount(a: { email: string; displayName: string; passwordHash?: string; googleSub?: string }) {
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { code: 'FREE' } });
    try {
      return await this.prisma.$transaction(async (tx) => {
        const u = await tx.user.create({
          data: {
            email: a.email, passwordHash: a.passwordHash ?? null, googleSub: a.googleSub ?? null,
            emailVerifiedAt: a.googleSub ? new Date() : null, // Google has verified it
            parentProfile: { create: { displayName: a.displayName, guardianConfirmedAt: new Date() } },
          },
        });
        const family = await tx.familyAccount.create({
          data: { name: `${a.displayName}'s family`, ownerId: u.id, members: { create: { userId: u.id, role: 'OWNER' } } },
        });
        if (plan) await tx.subscription.create({ data: { familyId: family.id, planId: plan.id, status: 'ACTIVE' } });
        return u;
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException('An account with this email already exists');
      throw e;
    }
  }

  /**
   * Sign in (or sign up) with Google. An account is found by Google's stable id. An existing password account with the same email
   * is deliberately NOT signed in this way: anyone could have registered that email first, so the owner connects Google from
   * Settings after signing in with the password.
   */
  async loginWithGoogle(dto: GoogleLoginDto, ip: string | null) {
    const g = await this.google.verify(dto.idToken);
    const linked = await this.prisma.user.findUnique({ where: { googleSub: g.sub } });
    if (linked) {
      if (linked.status === 'SUSPENDED') throw new UnauthorizedException('This account is suspended');
      await this.audit.record({ actorUserId: linked.id, action: 'LOGIN_GOOGLE', entity: 'users', entityId: linked.id, ip });
      return this.issueTokens(linked);
    }
    if (await this.prisma.user.findUnique({ where: { email: g.email }, select: { id: true } })) {
      throw new ConflictException({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists. Sign in with your password, then connect Google in Settings.' });
    }
    if (dto.guardianConfirmed !== true) {
      throw new BadRequestException({ error: 'GUARDIAN_CONSENT_REQUIRED', message: 'Please confirm you are the parent or legal guardian to create your account.', email: g.email, name: g.name });
    }
    const displayName = (dto.displayName?.trim() || g.name || g.email.split('@')[0]).slice(0, 80);
    const user = await this.createParentAccount({ email: g.email, displayName, googleSub: g.sub });
    await this.audit.record({ actorUserId: user.id, action: 'USER_REGISTERED', entity: 'users', entityId: user.id, metadata: { via: 'google' }, ip });
    return this.issueTokens(user);
  }

  /** A signed-in parent connects a Google account so they can use either way to sign in. */
  async linkGoogle(userId: string, idToken: string, ip: string | null) {
    const g = await this.google.verify(idToken);
    const taken = await this.prisma.user.findUnique({ where: { googleSub: g.sub }, select: { id: true } });
    if (taken && taken.id !== userId) throw new ConflictException('That Google account is already connected to another FamilyGuard account.');
    await this.prisma.user.update({ where: { id: userId }, data: { googleSub: g.sub } });
    await this.audit.record({ actorUserId: userId, action: 'GOOGLE_LINKED', entity: 'users', entityId: userId, ip });
    return this.me(userId);
  }

  /** Only allowed while a password exists, so the parent can never lock themselves out. */
  async unlinkGoogle(userId: string, ip: string | null) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!u.passwordHash) throw new BadRequestException('This account has no password yet, so Google is the only way in. Add a password first.');
    await this.prisma.user.update({ where: { id: userId }, data: { googleSub: null } });
    await this.audit.record({ actorUserId: userId, action: 'GOOGLE_UNLINKED', entity: 'users', entityId: userId, ip });
    return this.me(userId);
  }

  async login(emailRaw: string, password: string, ip: string | null) {
    const email = emailRaw.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    // always run a verification so response time does not reveal whether the email exists
    this.dummyHash ??= this.crypto.hashPassword('dummy-password-for-timing');
    const ok = await this.crypto.verifyPassword(user?.passwordHash ?? (await this.dummyHash), password) && !!user?.passwordHash;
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
      id: u.id, email: u.email, hasPassword: !!u.passwordHash, googleLinked: !!u.googleSub, role: u.role, status: u.status, locale: u.locale, timezone: u.timezone, weeklySummary: u.weeklySummary, dailySummary: u.dailySummary, monthlySummary: u.monthlySummary, quietFromMinute: u.quietFromMinute, quietToMinute: u.quietToMinute,
      displayName: u.parentProfile?.displayName, deletionRequestedAt: u.deletionRequestedAt,
      families: u.memberships.map((m) => ({ id: m.familyId, name: m.family.name, role: m.role, supportAccessUntil: m.family.supportAccessUntil, supportHelpUntil: m.family.supportHelpUntil })),
    };
  }

  async updateProfile(userId: string, dto: { timezone?: string; locale?: string; weeklySummary?: boolean; dailySummary?: boolean; monthlySummary?: boolean; quietFromMinute?: number | null; quietToMinute?: number | null }) {
    if (dto.timezone) {
      try { new Intl.DateTimeFormat('en', { timeZone: dto.timezone }); } catch { throw new BadRequestException('Unknown timezone'); }
    }
    if ((dto.quietFromMinute === undefined) !== (dto.quietToMinute === undefined) || ((dto.quietFromMinute === null) !== (dto.quietToMinute === null))) {
      throw new BadRequestException('Send both quiet-hours times, or both as null to turn them off.');
    }
    const oldZone = dto.timezone ? (await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } })).timezone : null;
    await this.prisma.user.update({ where: { id: userId }, data: { timezone: dto.timezone, locale: dto.locale, weeklySummary: dto.weeklySummary, dailySummary: dto.dailySummary, monthlySummary: dto.monthlySummary, quietFromMinute: dto.quietFromMinute, quietToMinute: dto.quietToMinute } });
    if (dto.timezone && oldZone && dto.timezone !== oldZone) await this.moveRuleTimes(userId, oldZone, dto.timezone);
    return this.me(userId);
  }

  /**
   * Bedtime and the other rules are saved with a timezone of their own. When the owner corrects theirs, rules still on the
   * old one follow, so 6:00 AM stays 6:00 AM where the family is. Phones pick this up with their next policy check.
   */
  private async moveRuleTimes(userId: string, from: string, to: string) {
    const child = { family: { ownerId: userId } };
    await this.prisma.$transaction([
      this.prisma.schedule.updateMany({ where: { timezone: from, child }, data: { timezone: to } }),
      this.prisma.callControlSettings.updateMany({ where: { quietTimezone: from, child }, data: { quietTimezone: to } }),
    ]);
  }

  /** Starts the deletion grace period; data is purged by the retention job after DELETION_GRACE_DAYS. */
  async requestDeletion(userId: string, proof: { password?: string; idToken?: string }, ip: string | null) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (u.passwordHash) {
      if (!proof.password || !(await this.crypto.verifyPassword(u.passwordHash, proof.password))) throw new BadRequestException('Password is incorrect');
    } else {
      // A Google-only account has no password: a fresh Google sign-in for the same person proves it is really them.
      const g = proof.idToken ? await this.google.verify(proof.idToken) : null;
      if (!g || g.sub !== u.googleSub) throw new BadRequestException('Sign in with Google again to confirm deleting this account.');
    }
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
