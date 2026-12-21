import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { AccessService } from '../common/access.service';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { CreateChildDto } from './families.dto';

@Injectable()
export class FamiliesService {
  constructor(private readonly prisma: PrismaService, private readonly access: AccessService, private readonly audit: AuditService) {}

  async listFamilies(userId: string) {
    const rows = await this.prisma.familyMember.findMany({
      where: { userId },
      include: { family: { include: { children: { include: { devices: { select: { id: true, name: true, status: true, enforcementTier: true, lastSeenAt: true, controlsAllowedAt: true, uninstallGuard: true } } } } } } },
    });
    return rows.map((m) => ({ id: m.familyId, name: m.family.name, role: m.role, children: m.family.children }));
  }

  /** Owner only. Lets staff read screen-time reports for 24 hours, or ends that at once. */
  async setSupportAccess(userId: string, familyId: string, enabled: boolean) {
    await this.access.requireOwner(userId, familyId);
    const supportAccessUntil = enabled ? new Date(Date.now() + 24 * 3600_000) : null;
    await this.prisma.familyAccount.update({ where: { id: familyId }, data: { supportAccessUntil } });
    await this.audit.record({ actorUserId: userId, familyId, action: enabled ? 'SUPPORT_ACCESS_ALLOWED' : 'SUPPORT_ACCESS_REMOVED', entity: 'family_accounts', entityId: familyId });
    return { supportAccessUntil };
  }

  /** Owner only. Lets staff change settings (never see location, camera, calls or use find-phone/erase) for 1 or 24 hours, or ends that at once. */
  async setSupportHelp(userId: string, familyId: string, hours: 0 | 1 | 24) {
    await this.access.requireOwner(userId, familyId);
    const supportHelpUntil = hours ? new Date(Date.now() + hours * 3600_000) : null;
    await this.prisma.familyAccount.update({ where: { id: familyId }, data: { supportHelpUntil } });
    await this.audit.record({ actorUserId: userId, familyId, action: hours ? 'SUPPORT_HELP_ALLOWED' : 'SUPPORT_HELP_REMOVED', entity: 'family_accounts', entityId: familyId, metadata: { hours } });
    return { supportHelpUntil };
  }

  /** Any guardian: whether help is on, and every change support has made, newest first. */
  async supportHelpLog(userId: string, familyId: string) {
    const family = await this.access.family(userId, familyId);
    const rows = await this.prisma.auditLog.findMany({
      where: { familyId, action: 'ADMIN_HELP_CHANGE' }, orderBy: { id: 'desc' }, take: 30, select: { createdAt: true, metadata: true },
    });
    const until = family.supportHelpUntil && family.supportHelpUntil > new Date() ? family.supportHelpUntil : null;
    return {
      supportHelpUntil: until,
      changes: rows.map((r) => {
        const m = (r.metadata ?? {}) as { what?: string; child?: string; why?: string };
        return { at: r.createdAt, what: m.what ?? '', child: m.child ?? '', why: m.why ?? '' };
      }),
    };
  }

  /** Children allowed by the family's live plan (FREE = 1). Basic safety is never gated, only scale. */
  private async maxChildren(familyId: string): Promise<number> {
    const sub = await this.prisma.subscription.findFirst({
      where: { familyId, status: { in: ['ACTIVE', 'TRIALING', 'PAST_DUE'] }, OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: new Date() } }] }, include: { plan: true },
    });
    if (sub) return sub.plan.maxChildren;
    const free = await this.prisma.subscriptionPlan.findUnique({ where: { code: 'FREE' } });
    return free?.maxChildren ?? 1;
  }

  async createChild(userId: string, familyId: string, dto: CreateChildDto) {
    await this.access.membership(userId, familyId);
    const [count, max] = await Promise.all([this.prisma.childProfile.count({ where: { familyId } }), this.maxChildren(familyId)]);
    if (count >= max) throw new ForbiddenException({ error: 'PLAN_LIMIT', message: `Your plan allows ${max} child profile(s)` });
    if (dto.birthYear > new Date().getUTCFullYear()) throw new BadRequestException('birthYear is in the future');
    const child = await this.prisma.childProfile.create({ data: { familyId, displayName: dto.displayName, birthYear: dto.birthYear } });
    await this.audit.record({ actorUserId: userId, familyId, action: 'CHILD_CREATED', entity: 'child_profiles', entityId: child.id });
    return child;
  }

  async listChildren(userId: string, familyId: string) {
    await this.access.membership(userId, familyId);
    return this.prisma.childProfile.findMany({ where: { familyId }, orderBy: { createdAt: 'asc' } });
  }

  async getChild(userId: string, childId: string) {
    await this.access.child(userId, childId);
    return this.prisma.childProfile.findUniqueOrThrow({ where: { id: childId }, include: { devices: true } });
  }

  async deleteChild(userId: string, childId: string) {
    const child = await this.access.child(userId, childId);
    await this.access.requireOwner(userId, child.familyId);
    await this.prisma.childProfile.delete({ where: { id: childId } });
    await this.audit.record({ actorUserId: userId, familyId: child.familyId, action: 'CHILD_DELETED', entity: 'child_profiles', entityId: childId });
    return { ok: true };
  }
}
