# Phase 7: Lost or stolen phone

Backend and parent app are done and tested. **The Android child app (`child-android/`) is not changed**, so none of this reaches a real phone yet. The rest of this page is the contract the child app must meet.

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
4. **Low battery:** send one last fix with `reason: "LOW_BATTERY"` and `batteryPercent` before shutdown. The offline alert then quotes it.
5. **WIPE_DATA** (`scope: FAMILYGUARD_DATA`): erase only FamilyGuard's own data, ack `EXECUTED` with `verified: true`; the server then unpairs and revokes the device.
6. Verify every command's signature before acting.

## Alerts (`SAFETY_ALERT`, `data.kind`)
`LOST_MODE_ON`, `LOST_MODE_OFF`, `LOST_MODE_ENDED`, `LOST_MODE_CONFIRMED`, `LOST_MODE_OFF_CONFIRMED`, `FIND_FAILED`, `FIND_UNANSWERED`, `ERASE_REQUESTED`, `ERASED`, `ERASE_EXPIRED`. The offline and low-battery alerts now include the last known location when allowed.

## Not possible without device support
Ringing, the lost-mode screen and the erase run on the phone. Nothing here can find a phone that is off, has no data, or has had FamilyGuard removed.
