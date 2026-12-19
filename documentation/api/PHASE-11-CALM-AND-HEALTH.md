# Protection health, age starters and calmer alerts

## Protection health card (parent app, Home)
Worked out in the app from facts it already has. Nothing is guessed.
- A phone that has not connected for 2 hours or more is a warning; 24 hours or more is serious and links to Find phone.
- A phone that can be uninstalled without asking (`removalProtection` NONE) is a warning.
- Battery at 15% or lower and not charging is a warning. An unknown battery is not a problem.
- No daily limit and no bedtime is a warning, shown only once the policy has loaded.
- Basic enforcement is only a tip, so the card never looks broken just because a phone is not in managed mode.
- No paired phone shows nothing here, because the "Pair a device" card covers it.

## Age starters (parent app, Limits)
"Suggest limits for their age" fills in the sliders for the child's age band (up to 8, 9 to 12, 13 to 15, 16 and over). It is a common starting point, not a rule and not medical advice. Nothing is sent until the parent presses Save.

## Calmer alerts
- **Quiet hours** (`PATCH /v1/me` with `quietFromMinute` and `quietToMinute`, minutes of the day; send both, or both `null` to turn off). The window may run past midnight. During quiet hours the phone alert is held back for that guardian, but the notification is still stored and listed in the app. `SOS`, `PROTECTION_LOST` and `PROTECTION_STILL_OFF` always ring.
- **Plain words.** Command notifications no longer show internal codes. "Change applied: Blocking com.example.game confirmed on Ali's phone (basic enforcement)" replaces `BLOCK_APPLICATION confirmed on ...`. The titles are now "Change applied", "Change failed" and "Change not confirmed".
- Migration `0014_quiet_hours`.

## Not built (needs a real phone or more design)
Child's own time-left screen, warm-up warnings before a limit, QR pairing and the guided setup wizard on the child's phone, approving a request straight from the notification, an evening digest that groups alerts, earned bonus time, habit badges and the graduation path.
