# Phase 12: removal password

A guardian can require a password before FamilyGuard is removed from a child's phone.

## What it does, honestly

| Phone | What the password does |
|---|---|
| **Managed (Device Owner, "Locked")** | The system blocks uninstalling the app. The only way the block is lifted from the phone is the "Remove FamilyGuard with my parent's password" button, which needs the password. Real protection. |
| **Ordinary phone (Device Admin, "Admin")** | It guards the in-app removal button. Android lets a child switch device admin off in Settings and uninstall without it, and an app cannot put a prompt in front of Settings (that needs the Accessibility Service, which Google Play restricts). The family is alerted the moment admin is switched off, as before. |
| **No protection** | Nothing to guard. |

The parent screen says this in words before and after the password is set.

## How it works

- **Server.** `PUT /v1/children/:childId/removal-pin` with `{ "pin": "482915" }` (6 to 8 digits; simple patterns such as `123456` or `000000` are refused). Only a salted PBKDF2-HMAC-SHA256 hash (310,000 rounds, 16-byte salt, 32-byte key) is stored on `child_profiles`. `DELETE` removes it. `GET` returns `{ set, setAt }` only. The password is never stored, logged or audited; setting and clearing are audited.
- **Policy.** The signed device policy carries `removalPin: { salt, hash, iterations }` (or `null`) so the phone can check a password offline. Parents never receive it: `GET /v1/children/:childId/policy` returns `removalPinSet: true|false` instead, and command views carry no payload. A new command `UPDATE_REMOVAL_PIN` delivers a change quickly; the next sync would also pick it up.
- **Phone.** `RemovalPin.kt` verifies a typed password with PBKDF2 (slow on purpose, off the main thread) and counts wrong tries. **Five wrong tries lock removal for 15 minutes.** The count and lock survive closing the app.
- **Reports to the family** (`POST /v1/device/removal-pin-events`, throttled):
  - `WRONG_ATTEMPTS`: "Wrong removal password on {child}'s phone". At most one per device per 10 minutes. Rings through quiet hours.
  - `REMOVED`: sent **before** anything is lifted. If the phone cannot reach the server, nothing is removed ("connect to the internet so your parent can be told"). On success the server unpairs the device, revokes its credentials, audits `DEVICE_REMOVED_WITH_PIN` and tells every guardian. Rings through quiet hours.
- The existing "ask my parent to allow removal" request and the parent's "Allow removal" button are unchanged.

## Known limits

- A 6-digit password has a million possibilities. Anyone who can read the hash off an ordinary phone could try them offline; the slow hash makes that costly, not impossible. A managed phone keeps the app's storage out of reach.
- The lock-out uses the phone's own clock, which a child could change.
- If the phone is offline when the correct password is entered, removal waits until it is online. That is deliberate.
- The Android code has been compiled and unit-tested by CI only, not run on a phone. See step 12 of `documentation/ANDROID-TEST-CHECKLIST.md`.
