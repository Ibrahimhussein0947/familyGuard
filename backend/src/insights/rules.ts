/**
 * Rule-based insights (Phase 10, step 1). Pure functions: the same numbers always give the same insights, and every
 * insight carries the exact figures it was computed from (`evidence`), so each message can be traced to stored usage rows.
 *
 * LATE_NIGHT_USAGE is deliberately not produced: the device uploads daily totals per app, not hourly usage, so
 * "used the phone late at night" cannot be measured honestly yet.
 */
export type Kind = 'EXCESSIVE_USAGE' | 'ENTERTAINMENT_TREND' | 'LIMIT_VIOLATIONS' | 'HABIT_CHANGE' | 'SCHEDULE_SUGGESTION';
export type Sev = 'INFO' | 'NOTICE' | 'WARNING';

export const THRESHOLDS = {
  minActiveDays: 3, // fewer days with data than this: say nothing rather than guess
  excessiveNoticeMin: 180, excessiveWarningMin: 240, // average minutes per day
  limitDaysNotice: 2, limitDaysWarning: 4,
  entertainmentRisePct: 30, entertainmentRiseMin: 60,
  habitChangePct: 40, habitChangeMin: 120, // week-over-week, both must hold
  scheduleSuggestionAvgMin: 120,
} as const;

export const ENTERTAINMENT_CATEGORIES = ['games', 'video', 'social'];

export interface InsightInput {
  childName: string;
  from: string; to: string; // the 7 days analysed (inclusive)
  days: { date: string; totalMs: number }[]; // exactly the 7 days, zero-filled
  previousTotalMs: number; // the 7 days before
  categories: Record<string, number>; // ms per category in the window
  previousCategories: Record<string, number>;
  deviceLimit?: { weekdayMinutes: number; weekendMinutes: number };
  hasBedtimeSchedule: boolean;
}

export interface Insight { kind: Kind; severity: Sev; message: string; evidence: Record<string, unknown> }

const MIN = 60_000;
const mins = (ms: number) => Math.round(ms / MIN);
const hm = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`);
const isWeekend = (date: string) => [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());

export function evaluate(i: InsightInput): Insight[] {
  const T = THRESHOLDS;
  const active = i.days.filter((d) => d.totalMs > 0).length;
  if (active < T.minActiveDays) return [];
  const window = { from: i.from, to: i.to };
  const totalMs = i.days.reduce((s, d) => s + d.totalMs, 0);
  const avg = mins(totalMs / 7);
  const out: Insight[] = [];

  if (i.deviceLimit) {
    const over = i.days.filter((d) => mins(d.totalMs) > (isWeekend(d.date) ? i.deviceLimit!.weekendMinutes : i.deviceLimit!.weekdayMinutes));
    if (over.length >= T.limitDaysNotice) {
      out.push({
        kind: 'LIMIT_VIOLATIONS', severity: over.length >= T.limitDaysWarning ? 'WARNING' : 'NOTICE',
        message: `${i.childName} went over the daily screen-time limit on ${over.length} of the last 7 days.`,
        evidence: { ...window, daysOver: over.map((d) => ({ date: d.date, minutes: mins(d.totalMs) })), limit: i.deviceLimit },
      });
    }
  }

  if (avg >= T.excessiveNoticeMin) {
    out.push({
      kind: 'EXCESSIVE_USAGE', severity: avg >= T.excessiveWarningMin ? 'WARNING' : 'NOTICE',
      message: `${i.childName} averaged ${hm(avg)} of screen time a day over the last 7 days.`,
      evidence: { ...window, averageMinutesPerDay: avg, totalMinutes: mins(totalMs), thresholdMinutes: avg >= T.excessiveWarningMin ? T.excessiveWarningMin : T.excessiveNoticeMin },
    });
  }

  const sum = (c: Record<string, number>) => ENTERTAINMENT_CATEGORIES.reduce((s, k) => s + (c[k] ?? 0), 0);
  const ent = sum(i.categories); const entPrev = sum(i.previousCategories);
  if (entPrev > 0 && ent > entPrev) {
    const pct = Math.round(((ent - entPrev) / entPrev) * 100);
    if (pct >= T.entertainmentRisePct && mins(ent - entPrev) >= T.entertainmentRiseMin) {
      out.push({
        kind: 'ENTERTAINMENT_TREND', severity: 'NOTICE',
        message: `Time on games, video and social apps rose ${pct}% compared with the week before (${hm(mins(entPrev))} to ${hm(mins(ent))}).`,
        evidence: { ...window, categories: ENTERTAINMENT_CATEGORIES, minutes: mins(ent), previousMinutes: mins(entPrev), changePct: pct },
      });
    }
  }

  if (i.previousTotalMs > 0) {
    const pct = Math.round(((totalMs - i.previousTotalMs) / i.previousTotalMs) * 100);
    const delta = mins(totalMs - i.previousTotalMs);
    if (Math.abs(pct) >= T.habitChangePct && Math.abs(delta) >= T.habitChangeMin) {
      out.push({
        kind: 'HABIT_CHANGE', severity: 'INFO',
        message: `Total screen time ${pct > 0 ? 'rose' : 'fell'} ${Math.abs(pct)}% compared with the week before (${hm(mins(i.previousTotalMs))} to ${hm(mins(totalMs))}).`,
        evidence: { ...window, minutes: mins(totalMs), previousMinutes: mins(i.previousTotalMs), changePct: pct },
      });
    }
  }

  if (!i.hasBedtimeSchedule && avg >= T.scheduleSuggestionAvgMin) {
    out.push({
      kind: 'SCHEDULE_SUGGESTION', severity: 'INFO',
      message: `No bedtime schedule is set. ${i.childName} averages ${hm(avg)} a day; a bedtime lock can help keep evenings screen-free.`,
      evidence: { ...window, averageMinutesPerDay: avg, hasBedtimeSchedule: false },
    });
  }
  return out;
}
