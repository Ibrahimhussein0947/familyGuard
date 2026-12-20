# Call controls

Five tools for a child's phone calls, all under **Safety > Calls** in the parent app. They build on the existing trusted-contacts mode and the phone's call-screening service; nothing here is hidden from the child.

| Tool | What it does | Who has to agree |
|---|---|---|
| **Blocked numbers** | Calls to and from these numbers are rejected by the phone. Up to 100. | The child gives FamilyGuard call screening (a one-time Android prompt). |
| **Call quiet hours** | Incoming calls are rejected in a chosen window (days, start, end, timezone) and, if chosen, during the bedtime and school schedules. The trusted-contacts list is the exception. Calls the child makes are not affected. | Same call-screening role. |
| **Who called** | A list of calls: number, the name if it is saved on the phone, incoming / outgoing / missed / rejected / blocked, when, how long. Kept 30 days. Only calls from the moment the child allowed it. | **The child**, with a switch and Android's call-log permission. A parent can never set it. |
| **Unknown-caller alert** | A notification when one number that is neither saved on the phone nor on the trusted list calls 2 to 10 times in a day (the parent chooses). Once per number per day. | Needs the call list to be on. |
| **Ask to call me** | The child gets a notification "{name} asked you to call {parent}". Tapping opens the dialer with the number filled in. The child decides whether to call. | Nothing: it is a prompt, not an action. Up to 5 an hour. |

## What it never does

No listening to or recording calls. No reading of text messages or chats. No call placed from the child's phone. Emergency numbers are never blocked. Android would not allow most of this to a normal app, and it would be covert surveillance.

## How it works

- **Policy.** Blocklist, quiet hours and the list switch go to the phone in the signed policy (`callControls`) inside a signed `UPDATE_CALL_CONTROLS` command, like every other rule. The phone applies them offline.
- **Order of checks** (`CallRules.decide`): emergency number, allow; young-child trusted-only mode; blocklist (both directions); quiet hours (incoming only, trusted contacts excepted). A hidden number is stopped by the trusted-only list and by quiet hours, not by the blocklist.
- **Numbers** are compared by their last 9 digits, so `+20 100 123 4567`, `0100-123-4567` and `00201001234567` match. Numbers under 7 digits never match.
- **The phone reports** `callScreeningHeld`, `callLogConsent`, `callLogPermission` on every heartbeat, so the parent screen says exactly what is missing ("Not working on the phone yet") instead of looking active.
- **The call list** is uploaded by the phone (`POST /device/calls`, at most 200 entries, nothing older than 30 days or from the future) only while the guardian's switch and the child's switch are both on. A call is stored once however often it is sent.
- **Switching off.** If the child turns sharing off, the guardians are notified. The call list can be cleared by a parent (audited) and is deleted automatically after 30 days.
- **Unknown caller.** A number is "unknown" when the phone has no saved name for it (Android keeps the contact name with each call) and it is not on the trusted list. No access to the child's contacts is needed.

## Endpoints

| Endpoint | Who |
|---|---|
| `GET /children/:id/call-controls` | guardian: settings, blocklist, trusted list, per-phone status and blockers, latest call-me requests |
| `PUT /children/:id/call-controls` | guardian: `logEnabled`, `unknownAlertEnabled`, `unknownAlertThreshold` (2-10), `quietEnabled`, `quietDaysMask`, `quietStartMinute`, `quietEndMinute`, `quietTimezone`, `quietDuringBedtime`, `quietDuringSchool` (anything left out keeps its value) |
| `PUT /children/:id/blocked-numbers` | guardian: `{numbers: [{name, phone}]}` replaces the list; international format only |
| `GET /children/:id/calls?limit&direction` · `DELETE /children/:id/calls` | guardian |
| `POST /devices/:id/call-me` | guardian: `{name, phone, note?}`, a signed command that lives for one hour |
| `POST /device/calls` | phone: `{entries: [{phone, name?, direction, startedAtMs, durationSec}]}` |

Tables: `call_control_settings`, `blocked_numbers`, `call_log_entries`, and three `devices` columns (migration `0020_call_controls`). Command types `UPDATE_CALL_CONTROLS`, `CALL_ME`.

## Android limits

- Call screening needs Android 10 or newer. A child can switch the role off in Android settings, so this is "basic" enforcement; the heartbeat tells the parent when it is not held.
- **Google Play** restricts the call-log permission to apps whose main purpose is calling. Expect to distribute the child app outside the Play Store.
- Text messages cannot be controlled this way (only the default messaging app can).
- Rejected calls usually still appear in the phone's own call log, which is how they appear in the parent's list.

## Tests

Backend `tests/calls.spec.ts` (19 tests: number matching, unknown-caller counting, signed policy and commands, validation, both consents, de-duplication, retention, isolation between families, the alert once per day, call-me limits and failure). Child app `CallRulesTest` (11). Parent app `test/calls_test.dart` (10). **Not tested on a real phone:** the call-screening service itself, the call-log query, and the "call me" notification and dialer.
