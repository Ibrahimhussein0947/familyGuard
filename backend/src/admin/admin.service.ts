import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma, WebCategory } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { NotificationsService } from '../notifications/notifications.service';
import { normalizeDomain } from '../web-protection/web-rules';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../common/crypto.service';
import { AuthUser } from '../common/guards';
import { PrismaService } from '../common/prisma.service';
import { ReportsService } from '../reports/reports.service';
import { RestrictionsService } from '../restrictions/restrictions.service';
import { requestContext } from '../common/request-context';
import { AdminLoginDto } from './admin.dto';
import { matchTotp, openSecret } from './totp';

const SESSION_S = 30 * 60;
const LONG_SESSION_S = 12 * 3600; // "keep me signed in": the code is still needed to start it
const PAGE_SIZE = 25;
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60_000;

/**
 * Only account-level events are shown to staff. Everything a family does (locations, camera, apps, commands) also goes
 * to the audit log, and none of that may appear here, so this is an allow-list.
 */
export const STAFF_VISIBLE_ACTIONS = [
  'ADMIN_PLAN_CHANGED', 'ADMIN_BREAK_GRANTED', 'ADMIN_BREAK_DECLINED', 'ADMIN_REPORT_VIEWED', 'SUPPORT_ACCESS_ALLOWED', 'SUPPORT_ACCESS_REMOVED', 'ADMIN_HELP_CHANGE', 'ADMIN_RELEASE_REQUESTED', 'ADMIN_RELEASE_CANCELLED', 'ADMIN_RELEASE_DONE', 'DEVICE_RELEASE_CANCELLED', 'SUPPORT_HELP_ALLOWED', 'SUPPORT_HELP_REMOVED',
  'ADMIN_PLAN_EDITED', 'ADMIN_PAYMENT_RECORDED', 'ADMIN_PAYMENT_VOIDED', 'ADMIN_CONTROL_VIEWED',
  'ADMIN_COMPLAINT_ANSWERED', 'ADMIN_LOGOUT', 'ADMIN_DOMAIN_BLOCKED', 'ADMIN_DOMAIN_UNBLOCKED',
  'ADMIN_LOGIN', 'ADMIN_LOGIN_FAILED', 'ADMIN_USER_SUSPENDED', 'ADMIN_USER_RESTORED', 'ADMIN_USER_SIGNED_OUT',
  'USER_REGISTERED', 'LOGIN', 'LOGIN_GOOGLE', 'LOGIN_FAILED', 'GOOGLE_LINKED', 'GOOGLE_UNLINKED',
  'REFRESH_REUSE_DETECTED', 'ACCOUNT_DELETION_REQUESTED', 'ACCOUNT_DELETION_CANCELLED',
];

/** The authenticator code is asked for only when the server is started with ADMIN_TWO_STEP=on. */
export const codeRequired = () => process.env.ADMIN_TWO_STEP === 'on';

/** Things a guardian does to a child's phone. Only the name, time, person and origin are shown to staff, never what was found. */
const CONTROL_ACTIONS = [
  'PAIRING_CODE_CREATED', 'ADMIN_RELEASE_REQUESTED', 'ADMIN_RELEASE_CANCELLED', 'ADMIN_RELEASE_DONE', 'DEVICE_RELEASE_CANCELLED', 'DEVICE_UNPAIRED', 'APP_BLOCKED', 'APP_UNBLOCKED', 'DEVICE_LOCATE_REQUESTED', 'DEVICE_RING_REQUESTED',
  'LOST_MODE_ENABLED', 'LOST_MODE_DISABLED', 'ERASE_REQUESTED', 'ERASE_CANCELLED', 'CALL_ME_SENT', 'CALL_LOG_CLEARED',
  'LOCATION_CHECKINS_ON', 'LOCATION_CHECKINS_OFF', 'REMOTE_MEDIA_VIEWED', 'REMOTE_MEDIA_DELETED', 'TIME_REQUEST_APPROVED', 'TIME_REQUEST_DECLINED',
];

/** Which app or browser: enough to spot a sign-in from somewhere unexpected. */
const appOf = (client: unknown) => {
  if (typeof client !== 'string') return null;
  if (client.startsWith('Dart/')) return 'Parent app';
  if (!client.includes('Mozilla')) return client.slice(0, 40);
  const system = ['Android', 'Windows', 'iPhone', 'iPad', 'Mac OS', 'Linux'].find((s) => client.includes(s));
  return system ? `Web browser (${system})` : 'Web browser';
};

/** Same secret the JWT module signs with (see common.module.ts). */
export const totpMasterKey = () => {
  const s = process.env.JWT_SECRET;
  return s && s.length >= 32 ? s : 'dev-only-insecure-secret-change-me-0000';
};

@Injectable()
export class AdminService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService, private readonly crypto: CryptoService,
    private readonly jwt: JwtService, private readonly audit: AuditService, private readonly reports: ReportsService,
    private readonly notifications: NotificationsService, private readonly restrictions: RestrictionsService,
  ) {}

  /** Email and password, plus the authenticator code when it is switched on. One error message for every failure. */
  async login(dto: AdminLoginDto, ip: string | null) {
    const email = dto.email.trim().toLowerCase();
    // counted per email, known or not, so guessing from many addresses is stopped and nothing is revealed
    const failures = await this.prisma.auditLog.count({
      where: { action: 'ADMIN_LOGIN_FAILED', createdAt: { gte: new Date(Date.now() - LOCK_MS) }, metadata: { path: ['email'], equals: email } },
    });
    if (failures >= MAX_FAILURES) throw new HttpException('Too many failed sign-ins. Try again in 15 minutes.', 429);
    const user = await this.prisma.user.findUnique({ where: { email } });
    this.dummyHash ??= this.crypto.hashPassword('dummy-password-for-timing');
    const passwordOk = await this.crypto.verifyPassword(user?.passwordHash ?? (await this.dummyHash), dto.password);
    const secret = user?.totpSecret ? openSecret(user.totpSecret, totpMasterKey()) : null;
    const withCode = codeRequired();
    const step = withCode && secret && dto.code ? matchTotp(secret, dto.code) : null;
    let ok = !!user && passwordOk && !!user.passwordHash && user.role !== 'PARENT' && user.status === 'ACTIVE' && (!withCode || step !== null);
    // claim the code atomically so it cannot be replayed
    if (ok && withCode) {
      const claimed = await this.prisma.user.updateMany({
        where: { id: user!.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step! } }] },
        data: { totpLastStep: step },
      });
      ok = claimed.count === 1;
    }
    if (!ok) {
      await this.audit.record({ action: 'ADMIN_LOGIN_FAILED', entity: 'users', metadata: { email }, ip });
      throw new UnauthorizedException(withCode ? 'Wrong email, password or code' : 'Wrong email or password');
    }
    await this.audit.record({ actorUserId: user!.id, action: 'ADMIN_LOGIN', entity: 'users', entityId: user!.id, ip });
    const expiresIn = dto.remember ? LONG_SESSION_S : SESSION_S;
    const sid = randomUUID();
    await this.prisma.user.update({ where: { id: user!.id }, data: { adminSessionId: sid } });
    const accessToken = await this.jwt.signAsync({ sub: user!.id, typ: 'admin', sid }, { expiresIn });
    return { accessToken, expiresIn, email: user!.email, role: user!.role };
  }

  async logout(actor: AuthUser, ip: string | null) {
    await this.prisma.user.update({ where: { id: actor.id }, data: { adminSessionId: null } });
    await this.audit.record({ actorUserId: actor.id, action: 'ADMIN_LOGOUT', entity: 'users', entityId: actor.id, ip });
    return { ok: true };
  }

  /** The shared internet-protection list that children's phones download. */
  async domains(page = 1, search?: string) {
    const where: Prisma.WebDomainCategoryWhereInput = { category: { not: null }, ...(search?.trim() && { domain: { contains: search.trim().toLowerCase() } }) };
    const [total, rows] = await Promise.all([
      this.prisma.webDomainCategory.count({ where }),
      this.prisma.webDomainCategory.findMany({ where, orderBy: [{ updatedAt: 'desc' }, { domain: 'asc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
    ]);
    return { total, page, pageSize: PAGE_SIZE, items: rows };
  }

  /** `category: null` marks the site as safe; the row stays so the AI check does not add it again. */
  async setDomain(actor: AuthUser, raw: string, category: WebCategory | null, reason: string, ip: string | null) {
    const domain = normalizeDomain(raw);
    if (!domain) throw new BadRequestException('Enter a website name like example.com');
    const data = { category, source: 'LIST' as const, confidence: 100 };
    await this.prisma.webDomainCategory.upsert({ where: { domain }, create: { domain, ...data }, update: data });
    await this.audit.record({ actorUserId: actor.id, action: category ? 'ADMIN_DOMAIN_BLOCKED' : 'ADMIN_DOMAIN_UNBLOCKED', entity: 'web_domain_categories', entityId: domain.slice(0, 64), metadata: { reason, domain, category }, ip });
    return { ok: true, domain };
  }

  /** Parents hear about it when staff open their child's report, at most once an hour. */
  private async tellOwner(ownerId: string, familyId: string) {
    const recent = await this.prisma.notification.count({
      where: { userId: ownerId, createdAt: { gte: new Date(Date.now() - 3600_000) }, data: { path: ['kind'], equals: 'SUPPORT_VIEWED' } },
    });
    if (!recent) {
      await this.notifications.create(ownerId, 'SYSTEM', 'Support viewed a report',
        'FamilyGuard support opened a screen-time report. You can turn off Support access in Settings.', { kind: 'SUPPORT_VIEWED', familyId });
    }
  }

  async users(page = 1, search?: string) {
    const where: Prisma.UserWhereInput = search?.trim() ? { email: { contains: search.trim().toLowerCase(), mode: 'insensitive' } } : {};
    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
        select: { id: true, email: true, role: true, status: true, createdAt: true, deletionRequestedAt: true, _count: { select: { memberships: true } } },
      }),
    ]);
    return { total, page, pageSize: PAGE_SIZE, items: rows.map(({ _count, ...u }) => ({ ...u, families: _count.memberships })) };
  }

  /** Counts and plan only: no child names and nothing about what any child does. */
  async families(page = 1, search?: string) {
    const q = search?.trim();
    const where: Prisma.FamilyAccountWhereInput = q
      ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { owner: { email: { contains: q, mode: 'insensitive' } } }] }
      : {};
    const [total, rows] = await Promise.all([
      this.prisma.familyAccount.count({ where }),
      this.prisma.familyAccount.findMany({
        where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
        select: {
          id: true, name: true, createdAt: true, supportAccessUntil: true, supportHelpUntil: true, owner: { select: { email: true } },
          _count: { select: { members: true, children: true } },
          children: { select: { _count: { select: { devices: true } } } },
          subscriptions: { where: { status: 'ACTIVE' }, orderBy: { startedAt: 'desc' }, take: 1, select: { plan: { select: { name: true } } } },
        },
      }),
    ]);
    return {
      total, page, pageSize: PAGE_SIZE,
      items: rows.map((f) => ({
        id: f.id, name: f.name, createdAt: f.createdAt, ownerEmail: f.owner.email,
        guardians: f._count.members, children: f._count.children,
        devices: f.children.reduce((n, c) => n + c._count.devices, 0),
        plan: f.subscriptions[0]?.plan.name ?? null,
        reportsOpenUntil: f.supportAccessUntil && f.supportAccessUntil > new Date() ? f.supportAccessUntil : null,
        helpOpenUntil: f.supportHelpUntil && f.supportHelpUntil > new Date() ? f.supportHelpUntil : null,
      })),
    };
  }

  async auditLog(page = 1) {
    const where: Prisma.AuditLogWhereInput = { action: { in: STAFF_VISIBLE_ACTIONS } };
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where, orderBy: { id: 'desc' }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
        select: { id: true, action: true, entityId: true, metadata: true, ip: true, createdAt: true, actor: { select: { email: true } } },
      }),
    ]);
    return {
      total, page, pageSize: PAGE_SIZE,
      items: rows.map((r) => ({
        id: String(r.id), action: r.action, actorEmail: r.actor?.email ?? null, targetId: r.entityId, ip: r.ip, createdAt: r.createdAt,
        details: r.action.startsWith('ADMIN_') ? r.metadata : null,
      })),
    };
  }

  /** Staff accounts are managed with the script on the server, never from the panel. */
  private async target(actor: AuthUser, userId: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!u) throw new NotFoundException('No such account');
    if (u.id === actor.id || u.role !== 'PARENT') throw new ForbiddenException('Staff accounts cannot be changed here');
    return u;
  }

  private revokeSessions(userId: string) {
    return this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private record(actor: AuthUser, action: string, userId: string, reason: string, ip: string | null) {
    return this.audit.record({ actorUserId: actor.id, action, entity: 'users', entityId: userId, metadata: { reason }, ip });
  }

  async suspend(actor: AuthUser, userId: string, reason: string, ip: string | null) {
    const u = await this.target(actor, userId);
    if (u.status === 'SUSPENDED') throw new BadRequestException('This account is already suspended');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { status: 'SUSPENDED' } }),
      this.revokeSessions(userId),
    ]); // push tokens stay: notifications.service still delivers a child's SOS, and nothing else

    await this.record(actor, 'ADMIN_USER_SUSPENDED', userId, reason, ip);
    return { ok: true };
  }

  async restore(actor: AuthUser, userId: string, reason: string, ip: string | null) {
    const u = await this.target(actor, userId);
    if (u.status !== 'SUSPENDED') throw new BadRequestException('This account is not suspended');
    await this.prisma.user.update({ where: { id: userId }, data: { status: u.deletionRequestedAt ? 'PENDING_DELETION' : 'ACTIVE' } });
    await this.record(actor, 'ADMIN_USER_RESTORED', userId, reason, ip);
    return { ok: true };
  }

  async signOut(actor: AuthUser, userId: string, reason: string, ip: string | null) {
    await this.target(actor, userId);
    await this.revokeSessions(userId);
    await this.record(actor, 'ADMIN_USER_SIGNED_OUT', userId, reason, ip);
    return { ok: true };
  }

  async setPlan(actor: AuthUser, familyId: string, planCode: string, reason: string, ip: string | null) {
    const [family, plan] = await Promise.all([
      this.prisma.familyAccount.findUnique({ where: { id: familyId }, select: { id: true } }),
      // Learn membership is not a family plan: it is added by recording a payment
      this.prisma.subscriptionPlan.findFirst({ where: { code: planCode, active: true, NOT: { code: 'LEARN' } } }),
    ]);
    if (!family) throw new NotFoundException('No such family');
    if (!plan) throw new BadRequestException('No such plan');
    await this.prisma.$transaction([
      this.prisma.subscription.updateMany({ where: { familyId, status: { in: ['ACTIVE', 'TRIALING', 'PAST_DUE'] } }, data: { status: 'CANCELED' } }),
      this.prisma.subscription.create({ data: { familyId, planId: plan.id, status: 'ACTIVE' } }),
    ]);
    await this.audit.record({ actorUserId: actor.id, familyId, action: 'ADMIN_PLAN_CHANGED', entity: 'family_accounts', entityId: familyId, metadata: { reason, plan: plan.code }, ip });
    return { ok: true };
  }

  /** Children's data is readable only while the family owner has allowed it. Checked on every request. */
  private async allowedFamily(familyId: string) {
    const family = await this.prisma.familyAccount.findUnique({ where: { id: familyId }, select: { ownerId: true, supportAccessUntil: true } });
    if (!family) throw new NotFoundException('No such family');
    if (!family.supportAccessUntil || family.supportAccessUntil <= new Date()) {
      throw new ForbiddenException('The parent has not allowed access. Ask them to turn on "Support access" in Settings.');
    }
    return family;
  }

  /** Settings help is allowed only while the owner has turned it on. Checked on every request, so ending it takes effect at once. */
  private async helpFamily(familyId: string) {
    const family = await this.prisma.familyAccount.findUnique({ where: { id: familyId }, select: { ownerId: true, supportHelpUntil: true } });
    if (!family) throw new NotFoundException('No such family');
    if (!family.supportHelpUntil || family.supportHelpUntil <= new Date()) {
      throw new ForbiddenException('The parent has not allowed help. Ask them to turn on "Let support help me" in Settings.');
    }
    return family;
  }

  async helpOverview(familyId: string) {
    const { ownerId: _o, supportHelpUntil } = await this.helpFamily(familyId);
    const children = await this.prisma.childProfile.findMany({ where: { familyId }, orderBy: { createdAt: 'asc' }, select: { id: true, displayName: true } });
    return { until: supportHelpUntil, children };
  }

  /** Rules only: limits, bedtime, blocked apps, website rules. No location, camera, calls, trusted contacts or removal password. */
  async helpSettings(familyId: string, childId: string) {
    const { ownerId } = await this.helpFamily(familyId);
    await this.helpChild(familyId, childId);
    const p = await this.restrictions.parentPolicy(ownerId, childId);
    return { limits: p.limits, schedules: p.schedules, blockedApps: p.blockedApps, websiteRules: p.websiteRules, webProtection: p.webProtection };
  }

  private async helpChild(familyId: string, childId: string) {
    const child = await this.prisma.childProfile.findFirst({ where: { id: childId, familyId }, select: { id: true, displayName: true } });
    if (!child) throw new NotFoundException('No such child');
    return child;
  }

  /**
   * Runs one settings change as the family would, but audit rows name the staff member. Only the kinds in `what` are reachable
   * from the routes: nothing here can read or change location, camera, calls, find-phone, lost mode, erase or the removal password.
   */
  async helpChange<T>(actor: AuthUser, familyId: string, childId: string, what: string, why: string, ip: string | null, run: (ownerId: string) => Promise<T>): Promise<T> {
    const { ownerId } = await this.helpFamily(familyId);
    const child = await this.helpChild(familyId, childId);
    const base = requestContext.getStore() ?? { ip, client: null };
    const result = await requestContext.run({ ...base, supportStaffId: actor.id }, () => run(ownerId));
    await this.audit.record({ actorUserId: actor.id, familyId, action: 'ADMIN_HELP_CHANGE', entity: 'child_profiles', entityId: childId, metadata: { what, child: child.displayName, why }, ip });
    await this.notifications.create(ownerId, 'SYSTEM', 'Support changed a setting',
      `FamilyGuard support changed ${what} for ${child.displayName}: ${why}`, { kind: 'SUPPORT_CHANGED', familyId });
    return result;
  }

  // ── breaks: a child who cannot reach a parent asks staff for time away from bedtime, school time and limits ──

  /** Open requests from children. Shows who is asking and why, never anything about what the child has been doing. */
  async breakRequests() {
    await this.prisma.additionalTimeRequest.updateMany({ where: { audience: 'SUPPORT', status: 'PENDING', expiresAt: { lte: new Date() } }, data: { status: 'EXPIRED' } });
    const rows = await this.prisma.additionalTimeRequest.findMany({
      where: { audience: 'SUPPORT', status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 100,
      include: { child: { select: { displayName: true, familyId: true, family: { select: { name: true, owner: { select: { email: true } } } } } }, device: { select: { name: true } } },
    });
    return rows.map((r) => ({
      id: r.id, familyId: r.child.familyId, family: r.child.family.name, parentEmail: r.child.family.owner.email, child: r.child.displayName,
      device: r.device.name, requestedMinutes: r.requestedMinutes, reason: r.reason, createdAt: r.createdAt, expiresAt: r.expiresAt,
    }));
  }

  async decideBreak(actor: AuthUser, requestId: string, approve: boolean, minutes: number | undefined, reason: string, ip: string | null) {
    const req = await this.prisma.additionalTimeRequest.findUnique({ where: { id: requestId }, include: { child: true } });
    if (!req || req.audience !== 'SUPPORT') throw new NotFoundException('No such request');
    if (req.status !== 'PENDING') throw new ConflictException(`Request is already ${req.status}`);
    if (req.expiresAt <= new Date()) {
      await this.prisma.additionalTimeRequest.update({ where: { id: requestId }, data: { status: 'EXPIRED' } });
      throw new ConflictException('Request has expired');
    }
    if (approve && !minutes) throw new BadRequestException('Say how many minutes to give (5 to 120)');
    const now = new Date();
    const given = approve ? minutes! : 0;
    const claimed = await this.prisma.additionalTimeRequest.updateMany({
      where: { id: requestId, status: 'PENDING' },
      data: { status: approve ? 'APPROVED' : 'DECLINED', decidedBy: actor.id, decidedAt: now, grantedMinutes: given },
    });
    if (claimed.count !== 1) throw new ConflictException('Request was decided already');
    const name = req.child.displayName;
    let until: Date | null = null;
    if (approve) {
      // Never shorten a break that is already running.
      const end = new Date(now.getTime() + given * 60_000);
      until = req.child.supportBreakUntil && req.child.supportBreakUntil > end ? req.child.supportBreakUntil : end;
      await this.prisma.childProfile.update({ where: { id: req.childId }, data: { supportBreakUntil: until } });
    }
    await this.audit.record({
      actorUserId: actor.id, familyId: req.child.familyId, action: approve ? 'ADMIN_BREAK_GRANTED' : 'ADMIN_BREAK_DECLINED',
      entity: 'additional_time_requests', entityId: requestId, metadata: { child: name, minutes: given, why: reason }, ip,
    });
    // The guardians always hear about it, with the reason staff gave.
    await this.notifications.notifyGuardians(req.child.familyId, 'TIME_REQUEST',
      approve ? `Support gave ${name} a break` : `Support declined ${name}'s request`,
      approve ? `FamilyGuard support paused ${name}'s bedtime, school time and limits for ${given} minutes: ${reason}` : `FamilyGuard support did not give ${name} a break: ${reason}`,
      { childId: req.childId, kind: approve ? 'SUPPORT_BREAK' : 'SUPPORT_DECLINED' });
    return { status: approve ? 'APPROVED' : 'DECLINED', minutes: given, until };
  }

  async children(familyId: string) {
    await this.allowedFamily(familyId);
    return this.prisma.childProfile.findMany({ where: { familyId }, orderBy: { createdAt: 'asc' }, select: { id: true, displayName: true } });
  }

  async report(actor: AuthUser, familyId: string, childId: string, kind: 'day' | 'weekly' | 'monthly', date: string, ip: string | null) {
    const { ownerId } = await this.allowedFamily(familyId);
    if (!(await this.prisma.childProfile.findFirst({ where: { id: childId, familyId }, select: { id: true } }))) throw new NotFoundException('No such child');
    const report = kind === 'day' ? await this.reports.daily(ownerId, childId, date)
      : kind === 'weekly' ? await this.reports.weekly(ownerId, childId, date)
      : await this.reports.monthly(ownerId, childId, date.slice(0, 7));
    await this.audit.record({ actorUserId: actor.id, familyId, action: 'ADMIN_REPORT_VIEWED', entity: 'child_profiles', entityId: childId, metadata: { kind, date }, ip });
    await this.tellOwner(ownerId, familyId);
    return report;
  }

  /**
   * Who can control this family's children's phones, which phones, and who did what from where. For spotting a stranger or a
   * taken-over account. Children are numbered, not named, and no result of any action is included. Each view is logged.
   */
  async control(actor: AuthUser, familyId: string, ip: string | null) {
    const family = await this.prisma.familyAccount.findUnique({
      where: { id: familyId },
      select: {
        members: { orderBy: { createdAt: 'asc' }, select: { role: true, user: { select: { id: true, email: true } } } },
        children: {
          orderBy: { createdAt: 'asc' },
          select: {
            devices: {
              select: {
                id: true, model: true, platform: true, osVersion: true, appVersion: true, status: true, lastSeenAt: true, lastSyncAt: true,
                enforcementTier: true, removalProtection: true, controlsAllowedAt: true, batteryPercent: true, batteryCharging: true, protectionLostAt: true,
                locationPermission: true, cameraPermission: true, callLogPermission: true, callScreeningHeld: true, lostModeUntil: true,
              },
            },
          },
        },
      },
    });
    if (!family) throw new NotFoundException('No such family');
    const guardians = await Promise.all(family.members.map(async (m) => {
      const last = await this.prisma.auditLog.findFirst({
        where: { actorUserId: m.user.id, action: { in: ['LOGIN', 'LOGIN_GOOGLE', 'USER_REGISTERED'] } }, orderBy: { id: 'desc' }, select: { createdAt: true, ip: true },
      });
      return { email: m.user.email, role: m.role, lastSignInAt: last?.createdAt ?? null, lastSignInIp: last?.ip ?? null };
    }));
    const rows = await this.prisma.auditLog.findMany({
      where: { familyId, action: { in: CONTROL_ACTIONS } }, orderBy: { id: 'desc' }, take: 50,
      select: { action: true, createdAt: true, ip: true, metadata: true, actor: { select: { email: true } } },
    });
    // Technical health only: no app names, locations, pictures or messages. Failed commands show their type and error code.
    const ids = family.children.flatMap((c) => c.devices.map((d) => d.id));
    const failed = await this.prisma.remoteCommand.findMany({
      where: { deviceId: { in: ids }, status: 'FAILED', createdAt: { gt: new Date(Date.now() - 7 * 24 * 3600_000) } },
      orderBy: { createdAt: 'desc' }, take: 20, select: { deviceId: true, type: true, createdAt: true, result: true },
    });
    const now = Date.now();
    const problems = (d: (typeof family.children)[number]['devices'][number]) => [
      ...(d.status !== 'ACTIVE' ? [`Device is ${d.status.toLowerCase()}`] : []),
      ...(d.lastSeenAt && now - d.lastSeenAt.getTime() > 24 * 3600_000 ? ['Not seen for more than 24 hours: phone off, no internet, or app removed'] : []),
      ...(d.lastSyncAt && now - d.lastSyncAt.getTime() > 24 * 3600_000 ? ['Has not synced for more than 24 hours'] : []),
      ...(d.protectionLostAt ? ['Removal protection was lost'] : []),
      ...(!d.controlsAllowedAt ? ['The child has not tapped Allow yet, so no limits or rules are enforced'] : []),
      ...(d.batteryPercent !== null && d.batteryPercent <= 10 && !d.batteryCharging ? ['Battery is very low'] : []),
      ...(!d.locationPermission ? ['Location permission is off on the phone'] : []),
      ...(d.platform === 'android' && d.enforcementTier === 'BASIC' ? ['Only basic protection is on (the child can work around it)'] : []),
    ];
    await this.audit.record({ actorUserId: actor.id, familyId, action: 'ADMIN_CONTROL_VIEWED', entity: 'family_accounts', entityId: familyId, ip });
    return {
      guardians,
      devices: family.children.flatMap((c, i) => c.devices.map(({ id, ...d }) => ({
        child: `Child ${i + 1}`, deviceId: id, ...d, lostMode: !!d.lostModeUntil && d.lostModeUntil.getTime() > now, problems: problems({ id, ...d }),
        failures: failed.filter((f) => f.deviceId === id).map((f) => ({ type: f.type, at: f.createdAt, code: (f.result as { code?: unknown } | null)?.code ?? null })),
      }))),
      actions: rows.map((r) => ({
        action: r.action, at: r.createdAt, by: r.actor?.email ?? null, ip: r.ip,
        from: appOf((r.metadata as { client?: unknown } | null)?.client),
      })),
    };
  }
}
