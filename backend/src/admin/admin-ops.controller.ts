import {
  BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { AuthUser, ClientIp, CurrentUser, Roles, RolesGuard, UserAuthGuard } from '../common/guards';
import { PrismaService } from '../common/prisma.service';
import { AuditQueryDto, FamilyListDto, PlanUpdateDto, SetFamilyPlanDto, SuspendDto, UserListDto } from './admin-ops.dto';

/**
 * Operations an administrator may perform. Deliberately account- and fleet-level only:
 * no child names, usage, location, rules or audit metadata (which can name apps) are ever returned here,
 * and every state change is written to the audit log with the acting admin.
 */
@Controller('admin')
@UseGuards(UserAuthGuard, RolesGuard)
@Roles('ADMIN')
export class AdminOpsController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  // ── Accounts ────────────────────────────────────────────────────────────────

  @Get('users')
  async users(@Query() q: UserListDto) {
    const where: Prisma.UserWhereInput = {
      ...(q.q ? { email: { contains: q.q, mode: 'insensitive' } } : {}),
      ...(q.role ? { role: q.role } : {}), ...(q.status ? { status: q.status } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where, orderBy: { createdAt: 'desc' }, take: q.take ?? 25, skip: q.skip ?? 0,
        select: {
          id: true, email: true, role: true, status: true, createdAt: true, deletionRequestedAt: true,
          parentProfile: { select: { displayName: true } },
          _count: { select: { ownedFamilies: true, refreshTokens: { where: { revokedAt: null, expiresAt: { gt: new Date() } } } } },
        },
      }),
    ]);
    return {
      total,
      items: rows.map((u) => ({
        id: u.id, email: u.email, displayName: u.parentProfile?.displayName ?? null, role: u.role, status: u.status,
        createdAt: u.createdAt, deletionRequestedAt: u.deletionRequestedAt,
        families: u._count.ownedFamilies, activeSessions: u._count.refreshTokens,
      })),
    };
  }

  @Post('users/:id/suspend')
  async suspend(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SuspendDto, @ClientIp() ip: string | null) {
    const target = await this.target(admin, id);
    if (target.role === 'ADMIN') throw new ConflictException('Administrator accounts cannot be suspended here');
    if (target.status === 'SUSPENDED') return { id, status: 'SUSPENDED' };
    // Suspension is enforced on every request by UserAuthGuard; revoking refresh tokens stops a silent re-login too.
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data: { status: 'SUSPENDED' } }),
      this.prisma.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.audit.record({ actorUserId: admin.id, action: 'ADMIN_USER_SUSPENDED', entity: 'users', entityId: id, ip,
      metadata: { reason: dto.reason ?? null } });
    return { id, status: 'SUSPENDED' };
  }

  @Post('users/:id/reactivate')
  async reactivate(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    const target = await this.target(admin, id);
    if (target.status !== 'SUSPENDED') throw new ConflictException('Account is not suspended');
    await this.prisma.user.update({ where: { id }, data: { status: 'ACTIVE' } });
    await this.audit.record({ actorUserId: admin.id, action: 'ADMIN_USER_REACTIVATED', entity: 'users', entityId: id, ip });
    return { id, status: 'ACTIVE' };
  }

  /** Sign the user out everywhere (lost phone, suspected takeover). Access tokens expire within 15 minutes. */
  @Post('users/:id/revoke-sessions')
  async revokeSessions(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    await this.target(admin, id);
    const r = await this.prisma.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.record({ actorUserId: admin.id, action: 'ADMIN_SESSIONS_REVOKED', entity: 'users', entityId: id, ip, metadata: { count: r.count } });
    return { id, revoked: r.count };
  }

  private async target(admin: AuthUser, id: string) {
    if (admin.id === id) throw new BadRequestException('You cannot do this to your own account');
    const t = await this.prisma.user.findUnique({ where: { id }, select: { id: true, role: true, status: true } });
    if (!t) throw new NotFoundException();
    return t;
  }

  // ── Families and plans ──────────────────────────────────────────────────────

  @Get('families')
  async families(@Query() q: FamilyListDto) {
    const where: Prisma.FamilyAccountWhereInput = q.q
      ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { owner: { email: { contains: q.q, mode: 'insensitive' } } }] } : {};
    const [total, rows] = await Promise.all([
      this.prisma.familyAccount.count({ where }),
      this.prisma.familyAccount.findMany({
        where, orderBy: { createdAt: 'desc' }, take: q.take ?? 25, skip: q.skip ?? 0,
        select: {
          id: true, name: true, createdAt: true, owner: { select: { email: true, status: true } },
          subscriptions: { orderBy: { startedAt: 'desc' }, take: 1, select: { status: true, plan: { select: { code: true } } } },
          _count: { select: { members: true, children: true } },
          children: { select: { _count: { select: { devices: true } } } },
        },
      }),
    ]);
    return {
      total,
      items: rows.map((f) => ({
        id: f.id, name: f.name, createdAt: f.createdAt, ownerEmail: f.owner.email, ownerStatus: f.owner.status,
        plan: f.subscriptions[0]?.plan.code ?? null, subscriptionStatus: f.subscriptions[0]?.status ?? null,
        guardians: f._count.members, children: f._count.children, devices: f.children.reduce((n, c) => n + c._count.devices, 0),
      })),
    };
  }

  @Put('families/:id/plan')
  async setPlan(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetFamilyPlanDto, @ClientIp() ip: string | null) {
    const [family, plan] = await Promise.all([
      this.prisma.familyAccount.findUnique({ where: { id }, select: { id: true, _count: { select: { children: true } } } }),
      this.prisma.subscriptionPlan.findUnique({ where: { code: dto.planCode } }),
    ]);
    if (!family || !plan) throw new NotFoundException();
    if (!plan.active) throw new ConflictException('That plan is not active');
    // Never silently orphan a child: downgrades below the current number of children are refused.
    if (family._count.children > plan.maxChildren) {
      throw new ConflictException(`This family has ${family._count.children} children; ${plan.code} allows ${plan.maxChildren}`);
    }
    const current = await this.prisma.subscription.findFirst({ where: { familyId: id }, orderBy: { startedAt: 'desc' } });
    if (current) await this.prisma.subscription.update({ where: { id: current.id }, data: { planId: plan.id, status: 'ACTIVE' } });
    else await this.prisma.subscription.create({ data: { familyId: id, planId: plan.id, status: 'ACTIVE' } });
    await this.audit.record({ actorUserId: admin.id, familyId: id, action: 'ADMIN_PLAN_CHANGED', entity: 'subscriptions', entityId: id, ip,
      metadata: { plan: plan.code } });
    return { id, plan: plan.code };
  }

  /** All plans including inactive ones (the public /plans route lists only active). Feature flags are not editable here. */
  @Get('plans')
  plans() {
    return this.prisma.subscriptionPlan.findMany({
      orderBy: { priceCents: 'asc' },
      select: { code: true, name: true, priceCents: true, currency: true, maxChildren: true, active: true, _count: { select: { subscriptions: true } } },
    });
  }

  @Patch('plans/:code')
  async updatePlan(@CurrentUser() admin: AuthUser, @Param('code') code: string, @Body() dto: PlanUpdateDto, @ClientIp() ip: string | null) {
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { code } });
    if (!plan) throw new NotFoundException();
    // New accounts are put on FREE at registration and basic safety is never gated, so FREE must stay available.
    if (code === 'FREE' && dto.active === false) throw new ConflictException('The FREE plan cannot be deactivated');
    if (dto.maxChildren !== undefined && dto.maxChildren < plan.maxChildren) {
      const families = await this.prisma.familyAccount.findMany({
        where: { subscriptions: { some: { planId: plan.id } } }, select: { _count: { select: { children: true } } },
      });
      if (families.some((f) => f._count.children > dto.maxChildren!)) {
        throw new ConflictException('Existing families on this plan already have more children than that');
      }
    }
    const updated = await this.prisma.subscriptionPlan.update({ where: { code }, data: dto });
    await this.audit.record({ actorUserId: admin.id, action: 'ADMIN_PLAN_UPDATED', entity: 'subscription_plans', entityId: code, ip,
      metadata: { ...dto } });
    return { code: updated.code, name: updated.name, priceCents: updated.priceCents, maxChildren: updated.maxChildren, active: updated.active };
  }

  // ── Fleet and growth (aggregates only) ──────────────────────────────────────

  @Get('devices/health')
  async deviceHealth() {
    const stale = new Date(Date.now() - 24 * 3600_000);
    const active = { status: 'ACTIVE' as const };
    const [tiers, protection, versions, staleCount, noPerm, total] = await Promise.all([
      this.prisma.device.groupBy({ by: ['enforcementTier'], where: active, _count: true }),
      this.prisma.device.groupBy({ by: ['removalProtection'], where: active, _count: true }),
      this.prisma.device.groupBy({ by: ['appVersion'], where: active, _count: true, orderBy: { _count: { appVersion: 'desc' } }, take: 10 }),
      this.prisma.device.count({ where: { ...active, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: stale } }] } }),
      this.prisma.device.count({ where: { ...active, locationPermission: false } }),
      this.prisma.device.count({ where: active }),
    ]);
    return {
      activeDevices: total, notSeenIn24h: staleCount, locationPermissionOff: noPerm,
      byEnforcementTier: Object.fromEntries(tiers.map((r) => [r.enforcementTier, r._count])),
      byRemovalProtection: Object.fromEntries(protection.map((r) => [r.removalProtection, r._count])),
      byAppVersion: Object.fromEntries(versions.map((r) => [r.appVersion ?? 'unknown', r._count])),
    };
  }

  /** Commands that failed or expired in the last 24 h, by type: a platform-health signal, no targets or children. */
  @Get('command-failures')
  async commandFailures() {
    const since = new Date(Date.now() - 24 * 3600_000);
    const rows = await this.prisma.remoteCommand.groupBy({
      by: ['type', 'status'], where: { createdAt: { gte: since }, status: { in: ['FAILED', 'EXPIRED'] } }, _count: true,
    });
    return rows.map((r) => ({ type: r.type, status: r.status, count: r._count }));
  }

  @Get('signups')
  async signups() {
    const rows = await this.prisma.$queryRaw<{ day: Date; n: number }[]>`
      SELECT date_trunc('day', created_at)::date AS day, count(*)::int AS n FROM users
      WHERE role = 'PARENT' AND created_at >= now() - interval '14 days' GROUP BY 1 ORDER BY 1`;
    return rows.map((r) => ({ day: r.day.toISOString().slice(0, 10), count: r.n }));
  }

  // ── Audit trail ─────────────────────────────────────────────────────────────

  /** Who did what and when. Metadata is withheld because it can name apps or sites a child uses. */
  @Get('audit')
  async auditTrail(@Query() q: AuditQueryDto) {
    const rows = await this.prisma.auditLog.findMany({
      where: q.action ? { action: { startsWith: q.action } } : {}, orderBy: { id: 'desc' }, take: q.take ?? 50,
      select: { id: true, action: true, entity: true, createdAt: true, actor: { select: { email: true } } },
    });
    return rows.map((r) => ({ id: String(r.id), action: r.action, entity: r.entity, at: r.createdAt, actorEmail: r.actor?.email ?? null }));
  }
}
