import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';

const DAY = 24 * 3600_000;
export const RETENTION = {
  usageDays: 90, commandDays: 180, notificationDays: 90, auditDays: 730, tokenAndPairingDays: 30, deletionGraceDays: 14,
  locationDays: 14, // far more sensitive than usage minutes, so kept for a much shorter time
  webDays: 30, // domain-level browsing: short, like location
  safetyDays: 180, // SOS alerts and safety signals: an incident record the family may want to look back on
  cameraImageDays: 7, // a camera snapshot is a photo of whoever was in frame; kept only briefly
  remoteMediaGraceDays: 0, // remote-camera files carry their own expiry (the guardian's retention setting); this only exists so the policy is in one place
  callLogDays: 30, // who called and when: sensitive, so kept as briefly as location
  cameraEventDays: 30, // the "something happened" log entry outlives the photo, but not by much
};

/** Enforces the documented data-retention policy. `run(now)` takes the clock so tests can fast-forward. */
@Injectable()
export class RetentionService {
  private readonly log = new Logger('Retention');
  constructor(private readonly prisma: PrismaService) {}

  async run(now = new Date()) {
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    const r = RETENTION;
    const out: Record<string, number> = {};

    out.learning = (await this.prisma.learnSet.deleteMany({ where: { day: { lt: ago(r.usageDays) } } })).count;
    out.learningReports = (await this.prisma.learningReport.deleteMany({ where: { createdAt: { lt: ago(r.usageDays) } } })).count;
    out.skillResults = (await this.prisma.skillResult.deleteMany({ where: { day: { lt: ago(r.usageDays) } } })).count;
    out.learnExams = (await this.prisma.learnExam.deleteMany({ where: { day: { lt: ago(r.usageDays) } } })).count;
    out.learnDocs = (await this.prisma.learnDoc.deleteMany({ where: { createdAt: { lt: ago(r.usageDays) } } })).count;
    out.dataUsage = (await this.prisma.appDataUsage.deleteMany({ where: { usageDate: { lt: ago(r.usageDays) } } })).count;
    out.usage = (await this.prisma.applicationUsage.deleteMany({ where: { usageDate: { lt: ago(r.usageDays) } } })).count;
    out.locations = (await this.prisma.deviceLocation.deleteMany({ where: { capturedAt: { lt: ago(r.locationDays) } } })).count;
    out.webUsage = (await this.prisma.webDomainUsage.deleteMany({ where: { usageDate: { lt: ago(r.webDays) } } })).count;
    out.sos = (await this.prisma.sosAlert.deleteMany({ where: { createdAt: { lt: ago(r.safetyDays) } } })).count;
    out.aiSummaries = (await this.prisma.aiWeeklySummary.deleteMany({ where: { createdAt: { lt: ago(90) } } })).count; // summaries are regenerated from usage if still wanted
    out.safetySignals = (await this.prisma.safetySignal.deleteMany({ where: { createdAt: { lt: ago(r.safetyDays) } } })).count;
    out.cameraImages = (await this.prisma.cameraEvent.updateMany({ where: { createdAt: { lt: ago(r.cameraImageDays) }, imageData: { not: null } }, data: { imageData: null, imageType: null } })).count;
    out.complaints = (await this.prisma.complaint.deleteMany({ where: { createdAt: { lt: ago(r.safetyDays) } } })).count;
    // a paid period that has run out; basic safety carries on, only the plan's extra child places end
    out.expiredPlans = (await this.prisma.subscription.updateMany({ where: { status: 'ACTIVE', currentPeriodEnd: { lt: now } }, data: { status: 'EXPIRED' } })).count;
    out.callLog = (await this.prisma.callLogEntry.deleteMany({ where: { startedAt: { lt: ago(r.callLogDays) } } })).count;
    out.remoteMedia = (await this.prisma.remoteMedia.deleteMany({ where: { expiresAt: { lte: ago(r.remoteMediaGraceDays) } } })).count;
    out.cameraEvents = (await this.prisma.cameraEvent.deleteMany({ where: { createdAt: { lt: ago(r.cameraEventDays) } } })).count;
    // only finished commands are removed; their logs cascade
    out.commands = (await this.prisma.remoteCommand.deleteMany({ where: { createdAt: { lt: ago(r.commandDays) }, status: { in: ['EXECUTED', 'FAILED', 'EXPIRED'] } } })).count;
    out.notifications = (await this.prisma.notification.deleteMany({ where: { createdAt: { lt: ago(r.notificationDays) } } })).count;
    // audit rows are append-only for updates; deleting past the retention window is the only removal path
    out.audit = (await this.prisma.auditLog.deleteMany({ where: { createdAt: { lt: ago(r.auditDays) } } })).count;
    out.pairings = (await this.prisma.devicePairing.deleteMany({ where: { expiresAt: { lt: ago(r.tokenAndPairingDays) } } })).count;
    out.refreshTokens = (await this.prisma.refreshToken.deleteMany({ where: { OR: [{ expiresAt: { lt: ago(r.tokenAndPairingDays) } }, { revokedAt: { lt: ago(r.tokenAndPairingDays) } }] } })).count;
    out.deviceCredentials = (await this.prisma.deviceCredential.deleteMany({ where: { OR: [{ expiresAt: { lt: ago(r.tokenAndPairingDays) } }, { revokedAt: { lt: ago(r.tokenAndPairingDays) } }] } })).count;

    // account deletion after the grace period: owned families first (cascade), then the user
    const doomed = await this.prisma.user.findMany({
      // a suspension must not cancel a deletion the person already asked for
      where: { status: { in: ['PENDING_DELETION', 'SUSPENDED'] }, deletionRequestedAt: { lt: ago(r.deletionGraceDays) } }, select: { id: true },
    });
    for (const u of doomed) {
      await this.prisma.familyAccount.deleteMany({ where: { ownerId: u.id } });
      await this.prisma.user.delete({ where: { id: u.id } });
    }
    out.accountsDeleted = doomed.length;
    this.log.log(`retention ${JSON.stringify(out)}`);
    return out;
  }
}
