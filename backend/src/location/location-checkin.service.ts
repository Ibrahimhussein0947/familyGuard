import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { distanceM } from '../safety/safety.service';

const SLACK_MS = 10 * 60_000; // the job runs hourly, so a check-in may come up to 10 minutes early rather than a whole hour late

/** Minute of the day (0-1439) in an IANA timezone. */
export function localMinuteOfDay(tz: string, now: Date): number {
  try {
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    return Number(p.find((x) => x.type === 'hour')!.value) * 60 + Number(p.find((x) => x.type === 'minute')!.value);
  } catch { return now.getUTCHours() * 60 + now.getUTCMinutes(); }
}

const ago = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 2) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
};

/**
 * Notification text. It names a saved place ("at School") or says the phone is away from saved places, and never
 * puts coordinates in a notification, because those show on a lock screen. The exact position stays in the app.
 */
export function checkinText(child: string, ageMs: number, place: string | null, hasZones: boolean, battery: number | null, stale: boolean): { title: string; body: string } {
  const whereShort = place ? `at ${place}` : hasZones ? 'away from your saved places' : null;
  const title = stale ? `${child}: no recent location` : whereShort ? `${child} is ${whereShort}` : `${child}: location check-in`;
  const parts = [stale ? `Last known${whereShort ? `: ${whereShort}` : ''}, ${ago(ageMs)}` : `Updated ${ago(ageMs)}`];
  if (battery !== null) parts.push(`battery ${battery}%`);
  if (stale) parts.push('the phone may be off or offline');
  return { title: title.slice(0, 120), body: `${parts.join(' · ')}. Open Location for the map.`.slice(0, 400) };
}

/**
 * Location check-ins: when a guardian has chosen "tell the family every N hours", every guardian gets a short
 * notification with the phone's last known place. It runs hourly and:
 *  - needs location sharing to be on (switching sharing off clears the schedule),
 *  - stays inside the chosen hours of the family's own time zone,
 *  - sends one check-in per interval, remembered in the database so a restart cannot double-send,
 *  - sends nothing if the phone has never reported a location.
 */
@Injectable()
export class LocationCheckinService {
  private readonly log = new Logger('LocationCheckin');
  constructor(private readonly prisma: PrismaService, private readonly notifications: NotificationsService) {}

  @Cron('20 * * * *')
  async hourly() {
    if (process.env.FG_DISABLE_JOBS === '1') return;
    await this.run().catch((e) => this.log.error(`location check-ins failed: ${(e as Error).message}`));
  }

  async run(now = new Date()): Promise<{ sent: number }> {
    let sent = 0;
    const children = await this.prisma.childProfile.findMany({
      where: { locationSharingEnabled: true, locationCheckinMinutes: { not: null } },
      include: { family: { include: { owner: { select: { timezone: true, status: true } } } }, safeZones: true },
    });
    for (const c of children) {
      if (c.family.owner.status !== 'ACTIVE') continue;
      const interval = c.locationCheckinMinutes! * 60_000;
      const minute = localMinuteOfDay(c.family.owner.timezone, now);
      if (minute < c.locationCheckinFrom || minute >= c.locationCheckinTo) continue;
      if (c.locationCheckinLastAt && now.getTime() - c.locationCheckinLastAt.getTime() < interval - SLACK_MS) continue;

      const fix = await this.prisma.deviceLocation.findFirst({ where: { childId: c.id }, orderBy: { capturedAt: 'desc' } });
      if (!fix) continue; // nothing has ever been reported: nothing true to say
      // compare-and-set so two overlapping runs cannot both announce this interval
      const claimed = await this.prisma.childProfile.updateMany({
        where: { id: c.id, locationCheckinLastAt: c.locationCheckinLastAt },
        data: { locationCheckinLastAt: now },
      });
      if (!claimed.count) continue;

      const age = now.getTime() - fix.capturedAt.getTime();
      const inside = c.safeZones.map((z) => ({ z, d: distanceM(z.latitude, z.longitude, fix.latitude, fix.longitude) })).filter((x) => x.d <= x.z.radiusM).sort((a, b) => a.d - b.d)[0];
      const stale = age > Math.max(2 * interval, 3 * 3_600_000);
      const { title, body } = checkinText(c.displayName, age, inside?.z.name ?? null, c.safeZones.length > 0, fix.batteryPercent ?? null, stale);
      await this.notifications.notifyGuardians(c.familyId, 'SAFETY_ALERT', title, body, { kind: 'LOCATION_CHECKIN', childId: c.id, deviceId: fix.deviceId });
      sent++;
    }
    if (sent) this.log.log(`location check-ins sent: ${sent}`);
    return { sent };
  }
}
