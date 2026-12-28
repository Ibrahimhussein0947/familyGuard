/** Pure rules for call controls: comparing phone numbers, who counts as unknown, and when to raise an alert. Kept apart so they are easy to test. */

export const E164 = /^\+[1-9]\d{6,14}$/;
export const MAX_BLOCKED = 100;
/** A number as a phone's contacts hold it: with or without the country code. Phones match on the last digits. */
export const SAVED_PHONE = /^\+?\d{7,15}$/;
export const MAX_CONTACTS = 600;
export const MAX_BATCH = 200;
export const MAX_AGE_DAYS = 30; // older entries are ignored: the log is for what is happening now, not an archive
export const CALL_ME_PER_HOUR = 5;
export const CALL_ME_TTL_MIN = 60;
export const UNKNOWN_WINDOW_HOURS = 24;
export const LOG_RETENTION_DAYS = 30;

const digits = (n: string) => n.replace(/\D/g, '');

/**
 * Numbers arrive as +20 100 123 4567, 0100-123-4567 or 00201001234567, and a phone may show a call without a country code, so numbers
 * are compared by their last 9 digits. Shorter than 7 digits never matches, so a short code cannot match somebody's real number.
 */
export function sameNumber(a: string, b: string): boolean {
  const x = digits(a), y = digits(b);
  if (x.length < 7 || y.length < 7) return false;
  const n = Math.min(9, x.length, y.length);
  return x.slice(-n) === y.slice(-n);
}

export type Dir = 'INCOMING' | 'OUTGOING' | 'MISSED' | 'REJECTED' | 'BLOCKED';
const CAME_IN: readonly Dir[] = ['INCOMING', 'MISSED', 'REJECTED', 'BLOCKED'];
export const isIncoming = (d: Dir) => CAME_IN.includes(d);

/** A caller is "unknown" when the phone has no saved name for it and the parent has not approved it. */
export function isUnknown(name: string | null | undefined, phone: string, trusted: { phone: string }[]): boolean {
  if (name && name.trim()) return false;
  if (digits(phone).length < 7) return false; // hidden or short numbers are not "a number to look up"
  return !trusted.some((t) => sameNumber(t.phone, phone));
}

/** The numbers that reached the threshold of incoming calls in the window, as one entry per number (spelled the way the phone showed it). */
export function repeatedUnknown(
  entries: { phone: string; name: string | null; direction: Dir; startedAt: Date }[], trusted: { phone: string }[], threshold: number, now: Date,
): { phone: string; count: number }[] {
  const since = now.getTime() - UNKNOWN_WINDOW_HOURS * 3600_000;
  const groups: { phone: string; count: number }[] = [];
  for (const e of entries) {
    if (!isIncoming(e.direction) || e.startedAt.getTime() < since || !isUnknown(e.name, e.phone, trusted)) continue;
    const g = groups.find((x) => sameNumber(x.phone, e.phone));
    if (g) g.count++; else groups.push({ phone: e.phone, count: 1 });
  }
  return groups.filter((g) => g.count >= threshold);
}

/** What stops the parent from relying on call controls on a phone, in plain words. Blocking needs the screening role; the log needs the child. */
export function callBlockers(d: { callScreeningHeld: boolean; callLogConsent: boolean; callLogPermission: boolean }, logWanted: boolean, name: string, blockingWanted: boolean) {
  const out: { code: string; text: string }[] = [];
  if (blockingWanted && !d.callScreeningHeld) out.push({ code: 'SCREENING_NOT_GRANTED', text: `Blocking and quiet hours do not work yet: ${name} has to give FamilyGuard call screening on the phone (a prompt in the FamilyGuard app).` });
  if (logWanted && !d.callLogConsent) out.push({ code: 'LOG_NOT_ALLOWED', text: `${name} has not allowed call sharing on the phone yet. It is a switch in the FamilyGuard app on their phone.` });
  else if (logWanted && !d.callLogPermission) out.push({ code: 'LOG_PERMISSION_MISSING', text: `Android's call-log permission is not granted to FamilyGuard on ${name}'s phone.` });
  return out;
}

/** Remove everything but digits and a leading plus, so a number is stored the one way. */
export function cleanPhone(p: string): string {
  const t = p.trim();
  return (t.startsWith('+') ? '+' : '') + digits(t);
}

export const CALL_DEFAULTS = {
  logEnabled: false, unknownAlertEnabled: false, unknownAlertThreshold: 3, quietEnabled: false, quietDaysMask: 127, quietStartMinute: 1320,
  quietEndMinute: 420, quietTimezone: 'UTC', quietDuringBedtime: false, quietDuringSchool: false,
};
