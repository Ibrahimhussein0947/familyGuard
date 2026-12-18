# Phase 7: Lost or stolen phone

Backend and parent app are done and tested. The Android child app now implements the contract below (items 1 to 5 and the erase in item 6), **but it has never been compiled or run**: this was written in an environment with no Android SDK or emulator. Only the pure rules in `FindRules.kt` are unit-tested (10 tests, run on the JVM). Build it in Android Studio and try each feature on a real phone before relying on it.

Where it lives in `child-android/`: `FindRules.kt` (pure rules), `FindPhone.kt` (`Battery`, `LostMode`, `Ringer`), `Sync.kt` (command handlers, location reasons, lost-mode restore, erase), `LocationReporter.fetchFresh`, `MainActivity` (lost-mode banner). Also in the child app now (same caveat: not compiled or run): the SOS button (`MainActivity`, `Sync.sendSos`, two-step confirm, location attached to that one press only), browsing counts (`Browsing` and `DomainCounter` in `SafetyAndroid.kt` / `SafetyRules.kt`) and trusted-contacts calls (`TrustedCallScreeningService`). Unit tests for the pure parts: `SafetyRulesTest` (19 tests). Honest limits:
- **Browsing counts** come from DNS lookups seen by the website filter, so they exist only while the family has website rules on (the filter is the only thing that sees DNS). They are lookups per domain, not page visits, and background hosts are dropped. Domain and category only: no URL, path, title or search.
- **Trusted contacts** is basic: it uses the system call-screening role, which the child must grant and can switch off in Settings. It rejects calls to and from numbers not on the list (emergency numbers always allowed). **Text messages cannot be controlled** by a normal app. The command is reported as failed (`NEEDS_CALL_SCREENING_ROLE`) until the role is held, so the parent never sees "done" for something not enforced. Android 8 and 9 (minSdk 26) have no call-screening role: `CALL_SCREENING_UNSUPPORTED`.
- The child app lists these in its rules section, as the transparency rule requires.

Things to check on a real phone: the ring is audible on silent; the "ringing" and "lost mode" notifications appear (Android 13+ needs the notification permission); lost mode keeps reporting with the screen off; erase unpairs and the guard stops; battery-saver settings on some makers (Xiaomi, Samsung) can stop background work.

## Rules the design keeps
- Location is shown only if sharing is on **or** lost mode is on. Lost mode is visible on the phone, ends by itself after 24 h, notifies every guardian and is written to the audit log.
- Locate is refused (409) when sharing is off and lost mode is off. Ring needs no location permission.
- "Erase" removes **FamilyGuard's own data only**, never photos, messages or accounts. The phone is unpaired only after it confirms.
- A request is shown as done only after the phone confirmed it with `result.verified: true`.

## Parent endpoints (guardian auth)
| Method | Path | Purpose |
|---|---|---|
| GET | `/v1/devices/:id/find` | status, last known fix, lost mode, latest locate/ring/erase command |
| POST | `/v1/devices/:id/find/locate` | ask the phone for a fresh fix (`LOCATE_NOW`) |
| POST | `/v1/devices/:id/find/ring` | `{seconds: 5..60}` (default 30), `RING_DEVICE` |
| PUT | `/v1/devices/:id/lost-mode` | `{enabled, message?<=200, contactPhone? E.164}` |
| POST | `/v1/devices/:id/erase` | `{confirm: true}`, `WIPE_DATA`, ttl 7 days |
| DELETE | `/v1/devices/:id/erase` | cancel (409 once the phone has started) |

## Device endpoint
`GET /v1/device/lost-mode` returns the signed lost-mode state, so the phone can restore it after a restart.

## What the child app must do
1. **LOCATE_NOW:** post a fix to the location endpoint with `reason: "LOCATE"` and `batteryPercent`, then ack `EXECUTED` with `result.verified: true`. If it cannot get a fix, ack `FAILED` with `result.code`.
2. **RING_DEVICE:** ring loudly for `payload.seconds`, even on silent, and show a visible "being rung" notice.
3. **ENABLE_LOST_MODE / DISABLE_LOST_MODE:** show the message and contact in a banner the child can see; while on, send fixes with `reason: "LOST_MODE"` even if sharing is off. Restore from `GET /device/lost-mode`.
4a. **Shutdown (best effort):** when Android announces a shutdown, take the last known position (no new GPS), save it locally, and try to send it for about 2.5 s with `reason: "SHUTDOWN"`. If it could not be sent, send it at the next start with its original `capturedAt` (the server accepts fixes up to 7 days old). Only while location sharing or lost mode is on. A forced power-off, a crash or a pulled battery gives no warning, so nothing is sent then.
4. **Low battery:** send one last fix with `reason: "LOW_BATTERY"` and `batteryPercent` before shutdown. The offline alert then quotes it.
5. **WIPE_DATA** (`scope: FAMILYGUARD_DATA`): erase only FamilyGuard's own data, ack `EXECUTED` with `verified: true`; the server then unpairs and revokes the device.
6. Verify every command's signature before acting.

## Alerts (`SAFETY_ALERT`, `data.kind`)
`LOST_MODE_ON`, `LOST_MODE_OFF`, `LOST_MODE_ENDED`, `LOST_MODE_CONFIRMED`, `LOST_MODE_OFF_CONFIRMED`, `FIND_FAILED`, `FIND_UNANSWERED`, `ERASE_REQUESTED`, `ERASED`, `ERASE_EXPIRED`. The offline and low-battery alerts now include the last known location when allowed.

## Not possible without device support
Ringing, the lost-mode screen and the erase run on the phone. Nothing here can find a phone that is off, has no data, or has had FamilyGuard removed.
