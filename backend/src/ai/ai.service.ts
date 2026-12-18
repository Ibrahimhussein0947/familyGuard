import { Inject, Injectable, Optional } from '@nestjs/common';
import { AccessService } from '../common/access.service';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { InsightsService } from '../insights/insights.service';
import { AI_CLIENT, TextWriter } from './claude.client';
import { buildFacts, SYSTEM_PROMPT, userPrompt, validate } from './summary-rules';

const COOLDOWN_MS = 10 * 60_000;

@Injectable()
export class AiService {
  private readonly failedAt = new Map<string, number>(); // childId -> last failed attempt, so a broken key or outage is not retried on every refresh

  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService, private readonly audit: AuditService,
    private readonly insights: InsightsService, @Optional() @Inject(AI_CLIENT) private readonly client: TextWriter | null,
  ) {}

  async settings(userId: string, familyId: string) {
    await this.access.family(userId, familyId);
    const f = await this.prisma.familyAccount.findUniqueOrThrow({ where: { id: familyId }, select: { aiSummariesEnabled: true } });
    return { enabled: f.aiSummariesEnabled, configured: !!this.client, model: this.client?.model ?? null };
  }

  /** Only the owner decides whether family data leaves the server. Turning it off also deletes every stored summary. */
  async setEnabled(userId: string, familyId: string, enabled: boolean) {
    await this.access.requireOwner(userId, familyId);
    await this.prisma.familyAccount.update({ where: { id: familyId }, data: { aiSummariesEnabled: enabled, aiSummariesEnabledAt: enabled ? new Date() : null } });
    if (!enabled) await this.prisma.aiWeeklySummary.deleteMany({ where: { child: { familyId } } });
    await this.audit.record({ actorUserId: userId, familyId, action: enabled ? 'AI_SUMMARIES_ENABLED' : 'AI_SUMMARIES_DISABLED', entity: 'family_accounts', entityId: familyId });
    return this.settings(userId, familyId);
  }

  async summary(userId: string, childId: string, now = new Date()) {
    const child = await this.access.child(userId, childId);
    const fam = await this.prisma.familyAccount.findUniqueOrThrow({ where: { id: child.familyId }, select: { aiSummariesEnabled: true } });
    const base = { enabled: fam.aiSummariesEnabled, configured: !!this.client };
    if (!fam.aiSummariesEnabled) return { ...base, available: false, summary: null, note: 'AI summaries are off. Nothing is sent anywhere.' };
    if (!this.client) return { ...base, available: false, summary: null, note: 'AI summaries are on, but this server has no AI key set up.' };

    const input = await this.insights.input(child.id, child.displayName, child.familyId, now);
    const windowTo = new Date(`${input.to}T00:00:00Z`);
    if (input.days.filter((d) => d.totalMs > 0).length < 3) return { ...base, available: false, enoughData: false, summary: null, note: 'Not enough usage this week to write a summary yet.' };

    const cached = await this.prisma.aiWeeklySummary.findUnique({ where: { childId_windowTo: { childId, windowTo } } });
    if (cached) return { ...base, available: true, summary: this.view(cached, input.from, input.to) };

    if (now.getTime() - (this.failedAt.get(childId) ?? 0) < COOLDOWN_MS) return { ...base, available: false, summary: null, note: 'The summary could not be written just now. It will try again in a few minutes.' };

    const facts = buildFacts(input); // no name, no apps, no places, no messages
    const out = validate(await this.client.write(SYSTEM_PROMPT, userPrompt(facts), 600), facts);
    if (!out) {
      this.failedAt.set(childId, now.getTime());
      return { ...base, available: false, summary: null, note: 'The summary could not be written just now. It will try again in a few minutes.' };
    }
    const row = await this.prisma.aiWeeklySummary
      .create({ data: { childId, windowTo, text: out.text, talkingPoints: out.talkingPoints, model: this.client.model } })
      .catch(() => this.prisma.aiWeeklySummary.findUniqueOrThrow({ where: { childId_windowTo: { childId, windowTo } } })); // a parallel request won the race
    await this.audit.record({ actorUserId: userId, familyId: child.familyId, action: 'AI_SUMMARY_GENERATED', entity: 'child_profiles', entityId: childId });
    return { ...base, available: true, summary: this.view(row, input.from, input.to) };
  }

  private view(r: { text: string; talkingPoints: unknown; model: string; createdAt: Date }, from: string, to: string) {
    return { text: r.text, talkingPoints: r.talkingPoints as string[], window: { from, to }, model: r.model, generatedAt: r.createdAt, label: 'Written by an AI from the numbers above. It can be wrong.' };
  }
}
