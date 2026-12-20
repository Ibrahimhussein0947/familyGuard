/**
 * Remote camera: the rules that do not need a database. A guardian can ask a child's phone for one photo or a short video, but only when
 * the guardian turned the feature on for that child AND the child switched it on, on the phone. The phone shows that it is capturing.
 */
export const COMMAND_TTL_MIN = 5; // a photo that arrives hours after it was asked for is not what anyone wanted, so a request is short-lived
export const MAX_REQUESTS_PER_HOUR = 12; // per phone
export const MAX_PHOTO_BYTES = 8_000_000;
export const MAX_VIDEO_BYTES = 40_000_000;
export const FAMILY_QUOTA_BYTES = 300_000_000; // oldest files go first once a family is over this
export const DEFAULT_VIDEO_SECONDS = 10;
export const MIN_VIDEO_SECONDS = 3;
export const ABSOLUTE_MAX_VIDEO_SECONDS = 60;
export const ONLINE_WITHIN_MS = 3 * 60_000; // phones report every ~15 s while the guard runs; this tolerates a few missed passes
export const CAPTURE_TYPES = ['CAPTURE_PHOTO', 'RECORD_VIDEO'] as const;
export type CaptureType = (typeof CAPTURE_TYPES)[number];
export const isCaptureType = (t: string): t is CaptureType => (CAPTURE_TYPES as readonly string[]).includes(t);

export type Kind = 'PHOTO' | 'VIDEO';
export type Facing = 'FRONT' | 'BACK';
export const commandTypeFor = (kind: Kind): CaptureType => (kind === 'PHOTO' ? 'CAPTURE_PHOTO' : 'RECORD_VIDEO');

/** What the media file really is, from its first bytes (the sender's claimed type is never trusted). */
export function sniffMedia(b: Uint8Array): { mime: 'image/jpeg' | 'video/mp4'; kind: Kind } | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', kind: 'PHOTO' };
  if (b.length > 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return { mime: 'video/mp4', kind: 'VIDEO' }; // "ftyp"
  return null;
}

export interface SettingsLike { enabled: boolean; maxVideoSeconds: number }
export interface PhoneLike { status: string; cameraConsent: boolean; cameraPermission: boolean; cameraFront: boolean; cameraBack: boolean }
export interface Blocker { code: string; text: string }

/** Why a request cannot be made right now, in plain words. Empty means the phone is ready. */
export function blockers(settings: SettingsLike | null, phone: PhoneLike, childName: string): Blocker[] {
  const out: Blocker[] = [];
  if (phone.status !== 'ACTIVE') out.push({ code: 'DEVICE_NOT_PAIRED', text: 'This phone is no longer paired.' });
  if (!settings?.enabled) out.push({ code: 'FEATURE_OFF', text: `Remote camera is off for ${childName}. Turn it on below first.` });
  if (!phone.cameraConsent) out.push({ code: 'CHILD_HAS_NOT_ALLOWED', text: `${childName} has not allowed the remote camera on the phone yet. It is a switch in the FamilyGuard app on their phone.` });
  else if (!phone.cameraPermission) out.push({ code: 'CAMERA_PERMISSION_MISSING', text: 'Android\'s camera permission is not granted to the FamilyGuard app on that phone.' });
  if (phone.cameraConsent && !phone.cameraFront && !phone.cameraBack) out.push({ code: 'NO_CAMERA', text: 'This phone did not report a camera.' });
  return out;
}

export function facingAvailable(phone: Pick<PhoneLike, 'cameraFront' | 'cameraBack'>, facing: Facing): boolean {
  return facing === 'FRONT' ? phone.cameraFront : phone.cameraBack;
}

/** Video length: whatever was asked for, never below the minimum or above what the guardian allowed. */
export function clampSeconds(asked: number | undefined, maxAllowed: number): number {
  const cap = Math.min(Math.max(maxAllowed, MIN_VIDEO_SECONDS), ABSOLUTE_MAX_VIDEO_SECONDS);
  return Math.min(Math.max(Math.round(asked ?? DEFAULT_VIDEO_SECONDS), MIN_VIDEO_SECONDS), cap);
}

/** The phone's reason code, as a sentence a parent can act on. Unknown codes are shown plainly, never hidden. */
export function failureText(code: unknown): string {
  switch (code) {
    case 'CONSENT_OFF': return 'the remote camera is switched off on the phone';
    case 'FEATURE_OFF': return 'the remote camera is turned off for this child';
    case 'CAMERA_PERMISSION_MISSING': return 'Android\'s camera permission is not granted to FamilyGuard';
    case 'NO_FRONT_CAMERA': return 'the phone has no front camera';
    case 'NO_BACK_CAMERA': return 'the phone has no back camera';
    case 'CAMERA_IN_USE': return 'the camera was in use by another app';
    case 'BLOCKED_BY_ANDROID': return 'Android did not let the app open the camera while the phone was in the background or locked. This works best when the phone is unlocked or set up in managed mode';
    case 'CAPTURE_FAILED': return 'the camera could not take it';
    case 'CAMERA_TIMEOUT': return 'the camera did not respond in time';
    case 'UPLOAD_FAILED': return 'it was taken but could not be sent (no connection)';
    case 'STOPPED_BY_CHILD': return 'it was stopped on the phone';
    case 'INTERRUPTED': return 'the app was interrupted while capturing';
    case 'LOW_STORAGE': return 'the phone is almost out of storage';
    case 'BAD_PAYLOAD': return 'the request was not understood by the phone';
    case 'UNSUPPORTED_COMMAND': return 'the FamilyGuard app on that phone is too old for this; update it';
    case 'COMMAND_EXPIRED': return 'the request had already expired';
    case 'BAD_SIGNATURE': case 'WRONG_DEVICE': return 'the phone did not trust the request';
    case 'CANCELLED_BY_GUARDIAN': return 'it was cancelled';
    case 'NOT_CONFIRMED_IN_TIME': return 'the phone did not answer in time. It may be off, offline or locked';
    default: return typeof code === 'string' && code ? `reason: ${code}` : 'no reason was given';
  }
}
