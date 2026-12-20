import { ForbiddenException, Inject, Injectable, Optional } from '@nestjs/common';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { AI_CLIENT, TextWriter } from '../ai/claude.client';
import { NotificationsService } from '../notifications/notifications.service';
import { BlockedBatchDto } from './web-protection.dto';
import {
  AI_MAX_DOMAINS_PER_REQUEST, AI_MAX_NEW_DOMAINS_PER_HOUR, CATEGORY_LABEL, CLASSIFY_SYSTEM, WebCat, classifyPrompt, enabledCategories, normalizeDomain,
  parseVerdicts, WEB_PROTECTION_OFF,
} from './web-rules';

type Device = { id: string; childId: string; familyId: string };

@Injectable()
export class WebProtectionService {
  /** childId -> how many new domains went to the AI in the current hour. One API instance by design, so memory is enough. */
  private readonly aiBudget = new Map<string, { hour: number; used: number }>();

  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService, private readonly notifications: NotificationsService,
    @Optional() @Inject(AI_CLIENT) private readonly client: TextWriter | null,
  ) {}

  private async settings(childId: string) {
    return (await this.prisma.webProtectionSettings.findUnique({ where: { childId } })) ?? { childId, ...WEB_PROTECTION_OFF };
  }

  // ───────── parent view ─────────

  async view(userId: string, childId: string) {
    await this.access.child(userId, childId);
    const s = await this.settings(childId);
    const since = new Date(Date.now() - 7 * 86_400_000);
    const recent = await this.prisma.safetySignal.count({ where: { childId, kind: 'WEB_BLOCKED', createdAt: { gte: since } } });
    return {
      adult: s.blockAdult, gambling: s.blockGambling, harmful: s.blockHarmful, dangerous: s.blockDangerous, safeSearch: s.safeSearch, aiCheck: s.aiCheck,
      aiAvailable: !!this.client, blockedAlertsLast7Days: recent,
    };
  }

  // ───────── device: category lists ─────────

  /** The domains of the categories this child has switched on, or `changed: false` when the phone already has this version. */
  async lists(device: Device, known?: string) {
    const cats = enabledCategories(await this.settings(device.childId));
    if (!cats.length) return { version: 'off', changed: known !== 'off', categories: {} as Record<string, string[]> };
    const agg = await this.prisma.webDomainCategory.aggregate({ where: { category: { in: cats } }, _count: { _all: true }, _max: { updatedAt: true } });
    const version = `${cats.join('+')}:${agg._count._all}:${agg._max.updatedAt?.getTime() ?? 0}`;
    if (known === version) return { version, changed: false };
    const rows = await this.prisma.webDomainCategory.findMany({ where: { category: { in: cats } }, select: { domain: true, category: true } });
    const categories: Record<string, string[]> = {};
    for (const c of cats) categories[c] = [];
    for (const r of rows) if (r.category) categories[r.category].push(r.domain);
    return { version, changed: true, categories };
  }

  // ───────── device: AI check of unknown domain names ─────────

  /** Only runs when the parent switched the AI check on for this child. Only bare domain names are ever sent to the AI. */
  async classify(device: Device, domains: string[]) {
    if (!(await this.settings(device.childId)).aiCheck) throw new ForbiddenException({ code: 'AI_CHECK_OFF', message: 'The AI check is not switched on for this child.' });
    const asked = [...new Set(domains.map(normalizeDomain).filter((d): d is string => !!d))].slice(0, AI_MAX_DOMAINS_PER_REQUEST);
    const results: Record<string, WebCat | null> = {};
    if (!asked.length) return { configured: !!this.client, results };
    const known = await this.prisma.webDomainCategory.findMany({ where: { domain: { in: asked } } });
    for (const k of known) results[k.domain] = k.category;
    const unknown = asked.filter((d) => !(d in results));
    if (!unknown.length || !this.client) return { configured: !!this.client, results };

    const take = this.takeBudget(device.childId, unknown.length);
    if (take < unknown.length) unknown.length = take; // over the hourly budget: the rest simply wait for a later request
    if (!unknown.length) return { configured: true, results };
    const verdicts = parseVerdicts(await this.client.write(CLASSIFY_SYSTEM, classifyPrompt(unknown), 800), unknown);
    for (const [domain, v] of verdicts) {
      await this.prisma.webDomainCategory.upsert({
        where: { domain }, create: { domain, category: v.category, source: 'AI', confidence: v.confidence },
        // an imported list entry is never overwritten by the AI
        update: {},
      });
      results[domain] = v.category;
    }
    return { configured: true, results };
  }

  private takeBudget(childId: string, want: number): number {
    const hour = Math.floor(Date.now() / 3_600_000);
    const b = this.aiBudget.get(childId);
    const cur = b && b.hour === hour ? b : { hour, used: 0 };
    const take = Math.max(0, Math.min(want, AI_MAX_NEW_DOMAINS_PER_HOUR - cur.used));
    cur.used += take;
    this.aiBudget.set(childId, cur);
    return take;
  }

  // ───────── device: "I blocked something" reports ─────────

  /**
   * One alert per child and category per 24 hours, however many attempts there were, so a child pressing reload does not flood
   * a parent's phone. The alert names the domains so a parent can allow a site that was blocked by mistake.
   */
  async blocked(device: Device, dto: BlockedBatchDto) {
    const child = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: device.childId } });
    const byCat = new Map<WebCat, { domain: string; count: number }[]>();
    for (const e of dto.entries) {
      const d = normalizeDomain(e.domain);
      if (!d) continue;
      byCat.set(e.category, [...(byCat.get(e.category) ?? []), { domain: d, count: e.count }]);
    }
    let alerts = 0;
    for (const [cat, items] of byCat) {
      const title = `Blocked a ${CATEGORY_LABEL[cat]} website`;
      const recent = await this.prisma.safetySignal.findFirst({ where: { childId: child.id, kind: 'WEB_BLOCKED', title, createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
      if (recent) continue;
      const total = items.reduce((s, i) => s + i.count, 0);
      const names = items.sort((a, b) => b.count - a.count).slice(0, 3).map((i) => i.domain);
      const ai = await this.prisma.webDomainCategory.count({ where: { domain: { in: names }, source: 'AI' } });
      const detail =
        `${child.displayName}'s phone blocked ${total} attempt${total === 1 ? '' : 's'} to open ${CATEGORY_LABEL[cat]} sites, for example ${names.join(', ')}. ` +
        `FamilyGuard sees website names only, never pages.${ai ? ' Some were identified by an AI and can be wrong.' : ''} If a site is fine, open Websites and allow it under Internet protection.`;
      await this.prisma.safetySignal.create({ data: { childId: child.id, deviceId: device.id, kind: 'WEB_BLOCKED', title, detail: detail.slice(0, 300) } });
      await this.notifications.notifyGuardians(child.familyId, 'SAFETY_ALERT', `${child.displayName}: ${title.toLowerCase()}`, `${total} attempt${total === 1 ? '' : 's'}, for example ${names[0]}. Open Safety to review.`, { kind: 'WEB_BLOCKED', childId: child.id, category: cat });
      alerts++;
    }
    return { ok: true, alerts };
  }
}
