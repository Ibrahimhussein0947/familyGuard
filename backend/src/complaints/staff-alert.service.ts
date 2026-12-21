import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../common/prisma.service';

/**
 * Tells FamilyGuard staff, outside the panel, that a safety complaint is waiting. It posts JSON {text} (and chat_id if set) to
 * SAFETY_ALERT_WEBHOOK_URL: a Telegram bot sendMessage URL, a Slack or Teams incoming webhook, or any service that accepts it.
 * The message never contains the complaint, the family or the child: that stays in the panel.
 */
@Injectable()
export class StaffAlertService {
  private readonly log = new Logger('StaffAlert');

  constructor(private readonly prisma: PrismaService) {}

  async send(text: string) {
    const url = process.env.SAFETY_ALERT_WEBHOOK_URL;
    if (!url) return;
    try {
      const chat = process.env.SAFETY_ALERT_CHAT_ID;
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, ...(chat && { chat_id: chat }) }), signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) this.log.warn(`alert not delivered: HTTP ${res.status}`);
    } catch (e) {
      this.log.warn(`alert not delivered: ${(e as Error).message}`);
    }
  }

  /** A reminder every 30 minutes while a safety complaint has gone two hours without an answer. */
  @Cron('*/30 * * * *')
  async remind() {
    const waiting = await this.prisma.complaint.count({ where: { category: 'SAFETY', status: 'OPEN', createdAt: { lt: new Date(Date.now() - 2 * 3600_000) } } });
    if (waiting) await this.send(`FamilyGuard: ${waiting} safety complaint${waiting > 1 ? 's' : ''} still waiting more than 2 hours. Open the admin panel.`);
  }
}
