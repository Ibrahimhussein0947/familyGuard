import { BadRequestException, Injectable } from '@nestjs/common';
import { CommandType, Prisma } from '@prisma/client';
import { AccessService } from '../common/access.service';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../common/crypto.service';
import { PrismaService } from '../common/prisma.service';
import { isoDate, localDate } from '../common/time';
import { CommandsService } from '../commands/commands.service';
import { SetTrustedContactsDto } from '../safety/safety.dto';
import { hashPin, isWeakPin } from '../common/removal-pin';
import { SetWebProtectionDto } from '../web-protection/web-protection.dto';
import { policyBlock } from '../web-protection/web-rules';
import { AppActionDto, SetLimitsDto, SetLocationSharingDto, SetRemovalPinDto, SetSchedulesDto, SetWebsitesDto } from './restrictions.dto';

@Injectable()
export class RestrictionsService {
  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService, private readonly commands: CommandsService,
    private readonly audit: AuditService, private readonly crypto: CryptoService,
  ) {}

  /** Full policy for a child; served to devices (offline enforcement) and embedded in update commands. */
  async snapshot(childId: string) {
    const child = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: childId } });
    const tz = await this.access.familyTimezone(child.familyId);
    const today = localDate(tz);
    const [limits, schedules, restrictions, websites, grants, latestRequest, contacts, webProt] = await Promise.all([
      this.prisma.screenTimeLimit.findMany({ where: { childId }, include: { category: true } }),
      this.prisma.schedule.findMany({ where: { childId } }),
      this.prisma.applicationRestriction.findMany({ where: { childId, state: 'BLOCKED' } }),
      this.prisma.websiteRestriction.findMany({ where: { childId } }),
      this.prisma.timeGrant.aggregate({ where: { childId, validDate: today }, _sum: { minutes: true } }),
      this.prisma.additionalTimeRequest.findFirst({ where: { childId }, orderBy: { createdAt: 'desc' } }),
      this.prisma.trustedContact.findMany({ where: { childId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.webProtectionSettings.findUnique({ where: { childId } }),
    ]);
    const body = {
      childId, serverTime: new Date().toISOString(), today: isoDate(today),
      limits: limits.map((l) => ({
        scope: l.scope, categoryKey: l.category?.key ?? null, packageName: l.packageName,
        weekdayMinutes: l.weekdayMinutes, weekendMinutes: l.weekendMinutes, enabled: l.enabled,
      })),
      schedules: schedules.map((s) => ({
        type: s.type, name: s.name, daysMask: s.daysMask, startMinute: s.startMinute, endMinute: s.endMinute, timezone: s.timezone, enabled: s.enabled,
      })),
      blockedApps: restrictions.map((r) => ({ packageName: r.packageName, reason: r.reason })),
      websiteRules: websites.map((w) => ({ mode: w.mode, domain: w.domain })),
      // Which categories the phone blocks, safe search, and whether unknown names may go to the AI check. All off for a child nobody configured.
      webProtection: policyBlock(webProt),
      locationSharingEnabled: child.locationSharingEnabled,
      trustedContactsOnly: child.trustedContactsOnly,
      // The phone checks a typed removal password against this offline. Never the password itself.
      removalPin: child.removalPinHash && child.removalPinSalt && child.removalPinIterations
        ? { salt: child.removalPinSalt, hash: child.removalPinHash, iterations: child.removalPinIterations } : null,
      trustedContacts: contacts.map((c) => ({ name: c.name, phone: c.phone })),
      extraMinutesToday: grants._sum.minutes ?? 0,
      latestTimeRequest: latestRequest
        ? { id: latestRequest.id, status: latestRequest.status, requestedMinutes: latestRequest.requestedMinutes, grantedMinutes: latestRequest.grantedMinutes }
        : null,
    };
    return { ...body, signature: this.crypto.signJson(body) };
  }

  async parentPolicy(userId: string, childId: string) {
    await this.access.child(userId, childId);
    // The removal-password hash goes to the child's phone only, never to a parent's screen.
    const { removalPin, signature: _s, ...rest } = await this.snapshot(childId);
    return { ...rest, removalPinSet: removalPin !== null };
  }

  async setLimits(userId: string, childId: string, dto: SetLimitsDto) {
    const child = await this.access.child(userId, childId);
    const cats = new Map((await this.prisma.appCategory.findMany()).map((c) => [c.key, c.id]));
    const rows = dto.limits.map((l) => {
      if (l.scope === 'CATEGORY') {
        const id = l.categoryKey && cats.get(l.categoryKey);
        if (!id) throw new BadRequestException(`Unknown categoryKey "${l.categoryKey}"`);
        if (l.packageName) throw new BadRequestException('CATEGORY limits cannot have packageName');
        return { childId, scope: l.scope, categoryId: id, packageName: null, weekdayMinutes: l.weekdayMinutes, weekendMinutes: l.weekendMinutes, enabled: l.enabled ?? true };
      }
      if (l.scope === 'APP') {
        if (!l.packageName || l.categoryKey) throw new BadRequestException('APP limits need packageName and no categoryKey');
        return { childId, scope: l.scope, categoryId: null, packageName: l.packageName, weekdayMinutes: l.weekdayMinutes, weekendMinutes: l.weekendMinutes, enabled: l.enabled ?? true };
      }
      if (l.packageName || l.categoryKey) throw new BadRequestException('DEVICE limits take no target');
      return { childId, scope: l.scope, categoryId: null, packageName: null, weekdayMinutes: l.weekdayMinutes, weekendMinutes: l.weekendMinutes, enabled: l.enabled ?? true };
    });
    await this.prisma.$transaction([this.prisma.screenTimeLimit.deleteMany({ where: { childId } }), this.prisma.screenTimeLimit.createMany({ data: rows })]);
    return this.afterPolicyChange(userId, child, 'LIMITS_UPDATED', 'UPDATE_SCREEN_TIME_LIMIT');
  }

  async setSchedules(userId: string, childId: string, dto: SetSchedulesDto) {
    const child = await this.access.child(userId, childId);
    for (const s of dto.schedules) {
      if (s.startMinute === s.endMinute) throw new BadRequestException('A schedule needs different start and end times');
      try { new Intl.DateTimeFormat('en', { timeZone: s.timezone }); } catch { throw new BadRequestException(`Unknown timezone "${s.timezone}"`); }
    }
    await this.prisma.$transaction([
      this.prisma.schedule.deleteMany({ where: { childId } }),
      this.prisma.schedule.createMany({ data: dto.schedules.map((s) => ({ ...s, childId, enabled: s.enabled ?? true })) }),
    ]);
    return this.afterPolicyChange(userId, child, 'SCHEDULES_UPDATED', 'UPDATE_BEDTIME');
  }

  /** On by nothing but a guardian's own action; off again if they change their mind. Either way the device is told. */
  async setLocationSharing(userId: string, childId: string, dto: SetLocationSharingDto) {
    const child = await this.access.child(userId, childId);
    // switching sharing off also ends the check-in notifications, so turning it back on never silently resumes them
    await this.prisma.childProfile.update({ where: { id: childId }, data: { locationSharingEnabled: dto.enabled, ...(dto.enabled ? {} : { locationCheckinMinutes: null, locationCheckinLastAt: null }) } });
    return this.afterPolicyChange(userId, child, dto.enabled ? 'LOCATION_SHARING_ENABLED' : 'LOCATION_SHARING_DISABLED', 'UPDATE_LOCATION_SHARING');
  }

  async trustedContacts(userId: string, childId: string) {
    const child = await this.access.child(userId, childId);
    const contacts = await this.prisma.trustedContact.findMany({ where: { childId }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, phone: true } });
    return { enabled: child.trustedContactsOnly, contacts };
  }

  /**
   * Young-child mode: calls and messages only with these numbers. The whole list is replaced at once and goes to the phone
   * in the signed policy. Emergency numbers are never blocked by the phone, so an empty list cannot be switched on.
   */
  async setTrustedContacts(userId: string, childId: string, dto: SetTrustedContactsDto) {
    const child = await this.access.child(userId, childId);
    const unique = new Map(dto.contacts.map((c) => [c.phone, { name: c.name.trim(), phone: c.phone }]));
    if (dto.enabled && unique.size === 0) throw new BadRequestException('Add at least one trusted contact before turning this on, or your child could not reach anyone.');
    await this.prisma.$transaction([
      this.prisma.trustedContact.deleteMany({ where: { childId } }),
      this.prisma.trustedContact.createMany({ data: [...unique.values()].map((c) => ({ childId, name: c.name, phone: c.phone })) }),
      this.prisma.childProfile.update({ where: { id: childId }, data: { trustedContactsOnly: dto.enabled } }),
    ]);
    return this.afterPolicyChange(userId, child, dto.enabled ? 'TRUSTED_CONTACTS_ENABLED' : 'TRUSTED_CONTACTS_UPDATED', 'UPDATE_TRUSTED_CONTACTS');
  }

  /** Set or change the password the child's phone asks for before FamilyGuard can be removed. */
  async setRemovalPin(userId: string, childId: string, dto: SetRemovalPinDto) {
    const child = await this.access.child(userId, childId);
    if (isWeakPin(dto.pin)) throw new BadRequestException('Pick a password that is not a simple pattern such as 123456 or 000000.');
    const h = hashPin(dto.pin);
    await this.prisma.childProfile.update({
      where: { id: childId },
      data: { removalPinSalt: h.salt, removalPinHash: h.hash, removalPinIterations: h.iterations, removalPinSetAt: new Date() },
    });
    return { ...(await this.afterPolicyChange(userId, child, 'REMOVAL_PIN_SET', 'UPDATE_REMOVAL_PIN')), set: true };
  }

  async clearRemovalPin(userId: string, childId: string) {
    const child = await this.access.child(userId, childId);
    await this.prisma.childProfile.update({
      where: { id: childId },
      data: { removalPinSalt: null, removalPinHash: null, removalPinIterations: null, removalPinSetAt: null },
    });
    return { ...(await this.afterPolicyChange(userId, child, 'REMOVAL_PIN_CLEARED', 'UPDATE_REMOVAL_PIN')), set: false };
  }

  /** Whether a removal password exists, and since when. The hash itself is never returned to a parent. */
  async removalPinStatus(userId: string, childId: string) {
    await this.access.child(userId, childId);
    const c = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: childId }, select: { removalPinHash: true, removalPinSetAt: true } });
    return { set: !!c.removalPinHash, setAt: c.removalPinSetAt };
  }

  async setWebsites(userId: string, childId: string, dto: SetWebsitesDto) {
    const child = await this.access.child(userId, childId);
    const unique = new Map(dto.rules.map((r) => [`${r.mode}:${r.domain}`, r]));
    await this.prisma.$transaction([
      this.prisma.websiteRestriction.deleteMany({ where: { childId } }),
      this.prisma.websiteRestriction.createMany({ data: [...unique.values()].map((r) => ({ childId, mode: r.mode, domain: r.domain, createdBy: userId })) }),
    ]);
    return this.afterPolicyChange(userId, child, 'WEBSITE_RULES_UPDATED', 'UPDATE_WEBSITE_RULE');
  }

  async setWebProtection(userId: string, childId: string, dto: SetWebProtectionDto) {
    const child = await this.access.child(userId, childId);
    await this.prisma.webProtectionSettings.upsert({ where: { childId }, create: { childId, ...dto }, update: { ...dto } });
    return this.afterPolicyChange(userId, child, 'WEB_PROTECTION_UPDATED', 'UPDATE_WEBSITE_RULE');
  }

  /** Desired state is stored first (so it applies to devices paired later); commands go to every active device. */
  async blockApp(userId: string, childId: string, dto: AppActionDto, idemKey?: string) {
    const child = await this.access.child(userId, childId);
    await this.prisma.applicationRestriction.upsert({
      where: { childId_packageName: { childId, packageName: dto.packageName } },
      create: { childId, packageName: dto.packageName, reason: dto.reason, createdBy: userId },
      update: { state: 'BLOCKED', reason: dto.reason, createdBy: userId },
    });
    await this.audit.record({ actorUserId: userId, familyId: child.familyId, action: 'APP_BLOCKED', entity: 'application_restrictions', entityId: dto.packageName, metadata: { childId } });
    return this.fanOut(userId, childId, 'BLOCK_APPLICATION', dto.packageName, { reason: dto.reason ?? null }, idemKey);
  }

  async unblockApp(userId: string, childId: string, dto: AppActionDto, idemKey?: string) {
    const child = await this.access.child(userId, childId);
    await this.prisma.applicationRestriction.deleteMany({ where: { childId, packageName: dto.packageName } });
    await this.audit.record({ actorUserId: userId, familyId: child.familyId, action: 'APP_UNBLOCKED', entity: 'application_restrictions', entityId: dto.packageName, metadata: { childId } });
    return this.fanOut(userId, childId, 'UNBLOCK_APPLICATION', dto.packageName, {}, idemKey);
  }

  async listRestrictions(userId: string, childId: string) {
    await this.access.child(userId, childId);
    const [apps, websites] = await Promise.all([
      this.prisma.applicationRestriction.findMany({ where: { childId } }),
      this.prisma.websiteRestriction.findMany({ where: { childId } }),
    ]);
    return { apps, websites };
  }

  private async afterPolicyChange(userId: string, child: { id: string; familyId: string }, action: string, type: CommandType) {
    await this.audit.record({ actorUserId: userId, familyId: child.familyId, action, entity: 'child_profiles', entityId: child.id });
    const snap = await this.snapshot(child.id);
    const { signature: _s, ...policy } = snap;
    return this.fanOut(userId, child.id, type, undefined, { policy } as unknown as Prisma.InputJsonObject);
  }

  /** One command per active device; `commands` is empty if the child has no paired device yet. */
  private async fanOut(userId: string, childId: string, type: CommandType, targetPackage: string | undefined, payload: Prisma.InputJsonObject, idemKey?: string) {
    const devices = await this.prisma.device.findMany({ where: { childId, status: 'ACTIVE' } });
    const commands = [];
    for (const d of devices) {
      const { command } = await this.commands.issue({
        userId, device: d, type, targetPackage, payload, idempotencyKey: idemKey ? `${idemKey}:${d.id}` : undefined,
      });
      commands.push(this.commands.view(command));
    }
    return { commands, note: devices.length ? undefined : 'No active device yet; the rule will apply when a device pairs.' };
  }
}
