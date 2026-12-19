/** Calendar date (YYYY-MM-DD) in an IANA timezone, as a UTC-midnight Date for @db.Date columns. */
export function localDate(timezone: string, now = new Date()): Date {
  let s: string;
  try {
    s = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    s = now.toISOString().slice(0, 10);
  }
  return new Date(`${s}T00:00:00.000Z`);
}

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
export const minutesFromNow = (m: number, now = new Date()) => new Date(now.getTime() + m * 60_000);

/** Minute of the day (0-1439) in an IANA timezone. */
export function localMinuteOfDay(timezone: string, now = new Date()): number {
  try {
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    return Number(p.find((x) => x.type === 'hour')!.value) * 60 + Number(p.find((x) => x.type === 'minute')!.value);
  } catch { return now.getUTCHours() * 60 + now.getUTCMinutes(); }
}

/** Is [minute] inside the quiet window from..to? The window may run past midnight (22:00 to 07:00). Equal ends mean no window. */
export function inQuietHours(from: number | null, to: number | null, minute: number): boolean {
  if (from === null || to === null || from === to) return false;
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}
