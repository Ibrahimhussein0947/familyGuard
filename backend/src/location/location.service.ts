import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { SafetyService } from '../safety/safety.service';
import { IngestLocationDto, SetLocationCheckinsDto } from './location.dto';

const MAX_RANGE_MS = 7 * 24 * 3600_000;
const MAX_HISTORY_ROWS = 2000;
const FUTURE_SLACK_MS = 5 * 60_000; // allow a little device/server clock drift

/**
 * Location is the most sensitive data this app collects, so it is handled differently from everything else:
 * off by default, a guardian must turn it on (ChildProfile.locationSharingEnabled, part of the signed policy),
 * and the server refuses fixes while it is off even if a device sends them (defence in depth, not just UI).
 */
@Injectable()
export class LocationService {
  constructor(private readonly prisma: PrismaService, private readonly access: AccessService, private readonly safety: SafetyService, private readonly audit: AuditService) {}

  async ingest(device: { id: string; childId: string }, dto: IngestLocationDto) {
    const [child, dev] = await Promise.all([
      this.prisma.childProfile.findUniqueOrThrow({ where: { id: device.childId } }),
      this.prisma.device.findUniqueOrThrow({ where: { id: device.id }, select: { lostModeUntil: true } }),
    ]);
    const now = Date.now();
    // Lost mode is the one other thing that allows fixes: a guardian declared this phone lost or stolen, it shows that on
    // the phone's screen, it expires on its own, and every guardian is told when it starts.
    const lost = dev.lostModeUntil !== null && dev.lostModeUntil.getTime() > now;
    if (!child.locationSharingEnabled && !lost) {
      throw new ForbiddenException('Location sharing is turned off for this child; ask your parent to turn it on.');
    }
    const rows = dto.fixes
      .map((f) => ({ ...f, t: Date.parse(f.capturedAt) }))
      .filter((f) => !Number.isNaN(f.t) && f.t <= now + FUTURE_SLACK_MS)
      .map((f) => ({
        deviceId: device.id, childId: device.childId, latitude: f.latitude, longitude: f.longitude,
        accuracyM: f.accuracyM ?? null, batteryPercent: f.batteryPercent ?? null, reason: f.reason ?? null, capturedAt: new Date(f.t),
      }));
    if (rows.length) {
      await this.prisma.deviceLocation.createMany({ data: rows });
      // Arrival/leaving alerts must never make a location upload fail.
      await this.safety.evaluateFixes(device, rows).catch(() => undefined);
    }
    return { accepted: rows.length };
  }

  /**
   * Every currently-active device of this child, each with its most recent fix if it has one, and whether the child
   * has granted the permission. One device can be "waiting for permission" and another "last known 2 min ago" at
   * the same time, so every device is listed, never only the ones that already have a fix.
   */
  async latest(userId: string, childId: string) {
    const child = await this.access.child(userId, childId);
    const devices = await this.prisma.device.findMany({ where: { childId, status: 'ACTIVE' }, select: { id: true, name: true, locationPermission: true } });
    const rows = await Promise.all(devices.map(async (d) => {
      const f = await this.prisma.deviceLocation.findFirst({ where: { deviceId: d.id }, orderBy: { capturedAt: 'desc' } });
      return {
        deviceId: d.id, deviceName: d.name, locationPermission: d.locationPermission,
        latitude: f?.latitude ?? null, longitude: f?.longitude ?? null, accuracyM: f?.accuracyM ?? null, capturedAt: f?.capturedAt.toISOString() ?? null,
      };
    }));
    return { sharingEnabled: child.locationSharingEnabled, devices: rows };
  }

  /** The check-in schedule, as the guardians chose it. minutes null means no check-in notifications. */
  async checkins(userId: string, childId: string) {
    const c = await this.access.child(userId, childId);
    return { sharingEnabled: c.locationSharingEnabled, minutes: c.locationCheckinMinutes, fromMinute: c.locationCheckinFrom, toMinute: c.locationCheckinTo };
  }

  /**
   * "From time to time": every guardian of the family gets a notification saying where the phone last was, as often
   * as a guardian chooses and only inside the chosen hours. It only reuses location the child already shares, so it
   * needs sharing to be on; turning sharing off clears the schedule.
   */
  async setCheckins(userId: string, childId: string, dto: SetLocationCheckinsDto) {
    const child = await this.access.child(userId, childId);
    if (dto.minutes !== null && !child.locationSharingEnabled) {
      throw new BadRequestException('Turn on location sharing first; check-ins only report location the child already shares.');
    }
    const from = dto.fromMinute ?? child.locationCheckinFrom;
    const to = dto.toMinute ?? child.locationCheckinTo;
    if (from >= to) throw new BadRequestException('The start time must be before the end time.');
    await this.prisma.childProfile.update({
      where: { id: childId },
      data: { locationCheckinMinutes: dto.minutes, locationCheckinFrom: from, locationCheckinTo: to, locationCheckinLastAt: null },
    });
    await this.audit.record({ actorUserId: userId, familyId: child.familyId, action: dto.minutes === null ? 'LOCATION_CHECKINS_OFF' : 'LOCATION_CHECKINS_ON', entity: 'child_profiles', entityId: childId, metadata: { minutes: dto.minutes, from, to } });
    return this.checkins(userId, childId);
  }

  async history(userId: string, childId: string, from: string, to: string, deviceId?: string) {
    await this.access.child(userId, childId);
    const f = new Date(from); const t = new Date(to);
    if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime())) throw new BadRequestException('from and to must be valid timestamps');
    if (f > t) throw new BadRequestException('from must not be after to');
    if (t.getTime() - f.getTime() > MAX_RANGE_MS) throw new BadRequestException('Range is limited to 7 days');
    if (deviceId) {
      const owns = await this.prisma.device.findFirst({ where: { id: deviceId, childId } });
      if (!owns) throw new BadRequestException('Unknown device for this child');
    }
    const rows = await this.prisma.deviceLocation.findMany({
      where: { childId, capturedAt: { gte: f, lte: t }, ...(deviceId ? { deviceId } : {}) },
      orderBy: { capturedAt: 'asc' }, take: MAX_HISTORY_ROWS,
    });
    return rows.map((r) => ({ deviceId: r.deviceId, latitude: r.latitude, longitude: r.longitude, accuracyM: r.accuracyM, capturedAt: r.capturedAt.toISOString() }));
  }
}
