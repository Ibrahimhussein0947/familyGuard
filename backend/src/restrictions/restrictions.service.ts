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
import { SetRemoteCameraDto } from '../remote-camera/remote-camera.dto';
import { SetBlockedDto, SetCallControlsDto } from '../calls/calls.dto';
import { CALL_DEFAULTS, E164, MAX_BLOCKED, sameNumber } from '../calls/calls-rules';
import { policyBlock } from '../web-protection/web-rules';
import { pledgeSummary } from '../extras/pledge';
import { AppActionDto, SetLimitsDto, SetLocationSharingDto, SetRemovalPinDto, SetSchedulesDto, SetWebsitesDto, UnlockDto } from './restrictions.dto';

@Injectable()
export class RestrictionsService {
  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService, private readonly commands: CommandsService,
    private readonly audit: AuditService, private readonly crypto: CryptoService,
  ) {}

  /** Full policy for a child; served to devices (offline enforcement) and embedded in update commands. */
  /** [open] false = the child's phone has not allowed controls yet: it gets a policy with nothing to enforce. */
  async snapshot(childId: string, open = true) {
    const child = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: childId } });
    const tz = await this.access.familyTimezone(child.familyId);
    const today = localDate(tz);
    const [limits, schedules, restrictions, websites, grants, latestRequest, contacts, webProt, camera, callCtl, blockedNums] = await Promise.all([
      this.prisma.screenTimeLimit.findMany({ where: { childId }, include: { category: true } }),
      this.prisma.schedule.findMany({ where: { childId } }),
      this.prisma.applicationRestriction.findMany({ where: { childId } }),
      this.prisma.websiteRestriction.findMany({ where: { childId } }),
      this.prisma.timeGrant.aggregate({ where: { childId, validDate: today }, _sum: { minutes: true } }),
      this.prisma.additionalTimeRequest.findFirst({ where: { childId }, orderBy: { createdAt: 'desc' } }),
      this.prisma.trustedContact.findMany({ where: { childId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.webProtectionSettings.findUnique({ where: { childId } }),
      this.prisma.remoteCameraSettings.findUnique({ where: { childId } }),
      this.prisma.callControlSettings.findUnique({ where: { childId } }),
      this.prisma.blockedNumber.findMany({ where: { childId }, orderBy: { createdAt: 'asc' } }),
    ]);
    const cc = { ...CALL_DEFAULTS, ...(callCtl ?? {}) };
    const running = (t: Date | null) => (t && t > new Date() ? t : null);
    const parentUnlock = running(child.parentUnlockUntil);
    // The phone knows one pause: whichever of the parent's and support's ends later.
    const pause = [running(child.supportBreakUntil), parentUnlock].reduce<Date | null>((a, b) => (b && (!a || b > a) ? b : a), null);
    const family = await this.prisma.familyAccount.findUniqueOrThrow({ where: { id: child.familyId } });
    const phoneFree = family.phoneFreeStart === null ? null : await pledgeSummary(this.prisma, family, today);
    const body = {
      childId, serverTime: new Date().toISOString(), today: isoDate(today),
      limits: limits.map((l) => ({
        scope: l.scope, categoryKey: l.category?.key ?? null, packageName: l.packageName,
        weekdayMinutes: l.weekdayMinutes, weekendMinutes: l.weekendMinutes, enabled: l.enabled,
      })),
      schedules: schedules.map((s) => ({
        type: s.type, name: s.name, daysMask: s.daysMask, startMinute: s.startMinute, endMinute: s.endMinute, timezone: s.timezone, enabled: s.enabled,
      })),
      blockedApps: restrictions.filter((r) => r.state === 'BLOCKED').map((r) => ({ packageName: r.packageName, reason: r.reason })),
      approveNewApps: child.approveNewApps,
      approvedApps: restrictions.filter((r) => r.state === 'ALLOWED_ALWAYS').map((r) => r.packageName),
      websiteRules: websites.map((w) => ({ mode: w.mode, domain: w.domain })),
      // Which categories the phone blocks, safe search, and whether unknown names may go to the AI check. All off for a child nobody configured.
      webProtection: policyBlock(webProt),
      // Whether a guardian has turned the remote camera on for this child. The phone also needs the child's own switch before it ever opens the camera.
      remoteCamera: { enabled: camera?.enabled ?? false, maxVideoSeconds: camera?.maxVideoSeconds ?? 15 },
      // What the phone's call screening applies: a blocklist and call quiet hours (the trusted list above is the exception during quiet hours), and whether the call log and the unknown-caller alert are on.
      callControls: {
        blockedNumbers: blockedNums.map((b) => ({ name: b.name, phone: b.phone })),
        quiet: { enabled: cc.quietEnabled, daysMask: cc.quietDaysMask, startMinute: cc.quietStartMinute, endMinute: cc.quietEndMinute, timezone: cc.quietTimezone, duringBedtime: cc.quietDuringBedtime, duringSchool: cc.quietDuringSchool },
        logEnabled: cc.logEnabled,
      },
      locationSharingEnabled: child.locationSharingEnabled,
      trustedContactsOnly: child.trustedContactsOnly,
      // The phone checks a typed removal password against this offline. Never the password itself.
      removalPin: child.removalPinHash && child.removalPinSalt && child.removalPinIterations
        ? { salt: child.removalPinSalt, hash: child.removalPinHash, iterations: child.removalPinIterations } : null,
      trustedContacts: contacts.map((c) => ({ name: c.name, phone: c.phone })),
      extraMinutesToday: grants._sum.minutes ?? 0,
      latestTimeRequest: latestRequest
        ? { id: latestRequest.id, status: latestRequest.status, requestedMinutes: latestRequest.requestedMinutes, grantedMinutes: latestRequest.grantedMinutes, audience: latestRequest.audience }
        : null,
      // While this time is in the future the phone lets every schedule and limit rest. A parent or staff set it; a child cannot.
      supportBreakUntil: pause?.toISOString() ?? null,
      // The parent's own "Unlock now", so both apps can say who paused the rules.
      parentUnlockUntil: parentUnlock?.toISOString() ?? null,
      quizEnabled: child.quizEnabled,
      learnEnabled: child.learnEnabled,
      gamesEnabled: child.gamesEnabled,
      gamesMinutes: child.gamesMinutes,
      sosSmsPhone: child.sosSmsPhone,
      // The phone cuts mobile internet once today's use reaches this. An unlock or a break does not lift it: data costs money.
      dataLimitMb: child.dataLimitMb,
      phoneFree,
      // Messages from the administrator to every child, from the last week. The phone shows each one once.
      announcements: (await this.prisma.announcement.findMany({
        where: { byApp: true, audience: { in: ['CHILDREN', 'EVERYONE'] }, createdAt: { gt: new Date(Date.now() - 7 * 86_400_000) } },
        orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, title: true, body: true },
      })),
    };
    const shown = open ? body : {
      ...body, limits: [], schedules: [], blockedApps: [], websiteRules: [], webProtection: policyBlock(null),
      remoteCamera: { enabled: false, maxVideoSeconds: body.remoteCamera.maxVideoSeconds },
      callControls: { ...body.callControls, blockedNumbers: [], quiet: { ...body.callControls.quiet, enabled: false }, logEnabled: false },
      locationSharingEnabled: false, trustedContactsOnly: false, removalPin: null, extraMinutesToday: 0, latestTimeRequest: null, supportBreakUntil: null, parentUnlockUntil: null, quizEnabled: false, learnEnabled: false, gamesEnabled: false, sosSmsPhone: null, phoneFree: null, dataLimitMb: null, approveNewApps: false, approvedApps: [],
    };
    const final = { ...shown, controlsAllowed: open };
    return { ...final, signature: this.crypto.signJson(final) };
  }

  /** What a phone is given: nothing to enforce until its child has tapped Allow. */
  async deviceSnapshot(deviceId: string, childId: string) {
    const d = await this.prisma.device.findUnique({ where: { id: deviceId }, select: { controlsAllowedAt: true } });
    return this.snapshot(childId, !!d?.controlsAllowedAt);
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

  /** Bedtime, school time, study time and limits rest for a short while. Blocked apps and websites stay blocked. */
  async unlock(userId: string, childId: string, dto: UnlockDto) {
    return this.setUnlock(userId, childId, new Date(Date.now() + dto.minutes * 60_000), 'PHONE_UNLOCKED');
  }

  /** Ends the parent's own unlock early. A break given by support is not touched. */
  async lockAgain(userId: string, childId: string) {
    return this.setUnlock(userId, childId, null, 'PHONE_LOCKED_AGAIN');
  }

  private async setUnlock(userId: string, childId: string, until: Date | null, action: string) {
    const child = await this.access.child(userId, childId);
    await this.prisma.childProfile.update({ where: { id: childId }, data: { parentUnlockUntil: until } });
    return { ...(await this.afterPolicyChange(userId, child, action, 'UPDATE_BEDTIME')), until };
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

  /** On only by a guardian's own action. Turning it off also withdraws any request the phone has not finished. */
  /** Replaces the blocklist. Calls to and from these numbers are rejected by the phone's call screening; emergency numbers are never blocked. */
  async setBlockedNumbers(userId: string, childId: string, dto: SetBlockedDto) {
    const child = await this.access.child(userId, childId);
    const unique = new Map(dto.numbers.map((n) => [n.phone, { name: n.name.trim(), phone: n.phone }]));
    // Saving the list again keeps who blocked each number.
    const stored = await this.prisma.blockedNumber.findMany({ where: { childId }, select: { phone: true, addedByChild: true } });
    const own = new Set(stored.filter((b) => b.addedByChild).map((b) => b.phone));
    // A number without a country code is accepted only when it came from the phone: already blocked, or in the shared contacts.
    const saved = new Set([...stored, ...(await this.prisma.phoneContact.findMany({ where: { childId }, select: { phone: true } }))].map((b) => b.phone));
    if ([...unique.keys()].some((p) => !E164.test(p) && !saved.has(p))) throw new BadRequestException('phone must be in international format, for example +201001234567');
    await this.prisma.$transaction([
      this.prisma.blockedNumber.deleteMany({ where: { childId } }),
      this.prisma.blockedNumber.createMany({ data: [...unique.values()].map((n) => ({ childId, name: n.name, phone: n.phone, addedByChild: own.has(n.phone) })) }),
    ]);
    return this.afterPolicyChange(userId, child, 'BLOCKED_NUMBERS_UPDATED', 'UPDATE_CALL_CONTROLS');
  }

  /**
   * The blocks a child chose on their own phone. Only those are replaced: a parent's blocks stay. A number the parent approved
   * as trusted cannot be blocked, so a child cannot cut off the people meant to reach them.
   */
  async setChildBlocks(deviceId: string, dto: SetBlockedDto) {
    const { childId, child } = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { child: true } });
    const [theirs, trusted] = await Promise.all([
      this.prisma.blockedNumber.findMany({ where: { childId, addedByChild: false }, select: { phone: true } }),
      this.prisma.trustedContact.findMany({ where: { childId }, select: { phone: true } }),
    ]);
    const unique = new Map(dto.numbers.map((n) => [n.phone, n]));
    for (const n of unique.values()) {
      if (trusted.some((t) => sameNumber(t.phone, n.phone))) throw new BadRequestException(`${n.name} is on your parent's trusted list, so it cannot be blocked.`);
    }
    const mine = [...unique.values()].filter((n) => !theirs.some((t) => t.phone === n.phone));
    if (mine.length + theirs.length > MAX_BLOCKED) throw new BadRequestException('Too many blocked numbers');
    await this.prisma.$transaction([
      this.prisma.blockedNumber.deleteMany({ where: { childId, addedByChild: true } }),
      this.prisma.blockedNumber.createMany({ data: mine.map((n) => ({ childId, name: n.name.trim(), phone: n.phone, addedByChild: true })) }),
    ]);
    await this.audit.record({ familyId: child.familyId, action: 'BLOCKED_NUMBERS_SET_BY_CHILD', entity: 'child_profiles', entityId: childId });
    return { blocked: mine.length };
  }

  /** Quiet hours, the call log and the unknown-caller alert. Anything left out keeps its current value. */
  async setCallControls(userId: string, childId: string, dto: SetCallControlsDto) {
    const child = await this.access.child(userId, childId);
    const { quietTimezone, ...rest } = dto;
    if (quietTimezone) { try { new Intl.DateTimeFormat('en', { timeZone: quietTimezone }); } catch { throw new BadRequestException(`Unknown timezone "${quietTimezone}"`); } }
    const cur = { ...CALL_DEFAULTS, ...((await this.prisma.callControlSettings.findUnique({ where: { childId } })) ?? {}) };
    const next = { ...cur, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)), ...(quietTimezone ? { quietTimezone } : {}) };
    // The alert counts calls from the stored log, so it cannot run without it.
    if (next.unknownAlertEnabled && !next.logEnabled) throw new BadRequestException('Turn on the call log first: the unknown-caller alert counts calls from it.');
    if (next.quietStartMinute === next.quietEndMinute) throw new BadRequestException('Quiet hours need different start and end times');
    const data = {
      logEnabled: next.logEnabled, unknownAlertEnabled: next.unknownAlertEnabled, unknownAlertThreshold: next.unknownAlertThreshold, quietEnabled: next.quietEnabled,
      quietDaysMask: next.quietDaysMask, quietStartMinute: next.quietStartMinute, quietEndMinute: next.quietEndMinute, quietTimezone: next.quietTimezone,
      quietDuringBedtime: next.quietDuringBedtime, quietDuringSchool: next.quietDuringSchool,
    };
    await this.prisma.callControlSettings.upsert({ where: { childId }, create: { childId, ...data }, update: data });
    return this.afterPolicyChange(userId, child, 'CALL_CONTROLS_UPDATED', 'UPDATE_CALL_CONTROLS');
  }

  async setRemoteCamera(userId: string, childId: string, dto: SetRemoteCameraDto) {
    const child = await this.access.child(userId, childId);
    const data = { enabled: dto.enabled, ...(dto.maxVideoSeconds !== undefined ? { maxVideoSeconds: dto.maxVideoSeconds } : {}), ...(dto.retentionDays !== undefined ? { retentionDays: dto.retentionDays } : {}) };
    await this.prisma.remoteCameraSettings.upsert({ where: { childId }, create: { childId, ...data }, update: data });
    if (!dto.enabled) {
      const now = new Date();
      await this.prisma.remoteCommand.updateMany({
        where: { childId, type: { in: ['CAPTURE_PHOTO', 'RECORD_VIDEO'] }, status: { in: ['PENDING', 'SENT', 'RECEIVED'] } },
        data: { status: 'EXPIRED', completedAt: now, result: { code: 'FEATURE_OFF' } },
      });
    }
    return this.afterPolicyChange(userId, child, dto.enabled ? 'REMOTE_CAMERA_ENABLED' : 'REMOTE_CAMERA_DISABLED', 'UPDATE_REMOTE_CAMERA');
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

  /** A parent's OK for an app the phone is holding because it was newly installed. It also lifts a block. */
  async allowApp(userId: string, childId: string, dto: AppActionDto, idemKey?: string) {
    const child = await this.access.child(userId, childId);
    await this.prisma.applicationRestriction.upsert({
      where: { childId_packageName: { childId, packageName: dto.packageName } },
      create: { childId, packageName: dto.packageName, state: 'ALLOWED_ALWAYS', createdBy: userId },
      update: { state: 'ALLOWED_ALWAYS', reason: null, createdBy: userId },
    });
    await this.audit.record({ actorUserId: userId, familyId: child.familyId, action: 'APP_ALLOWED', entity: 'application_restrictions', entityId: dto.packageName, metadata: { childId } });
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
    const active = await this.prisma.device.findMany({ where: { childId, status: 'ACTIVE' } });
    // A phone whose child has not tapped Allow yet is not sent anything: the rule is saved and reaches it in its policy once allowed.
    const devices = active.filter((d) => d.controlsAllowedAt);
    const commands = [];
    for (const d of devices) {
      const { command } = await this.commands.issue({
        userId, device: d, type, targetPackage, payload, idempotencyKey: idemKey ? `${idemKey}:${d.id}` : undefined,
      });
      commands.push(this.commands.view(command));
    }
    return { commands, note: devices.length ? undefined : active.length ? 'Saved. It will apply when your child allows controls on their phone.' : 'No active device yet; the rule will apply when a device pairs.' };
  }
}
