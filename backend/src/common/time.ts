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
