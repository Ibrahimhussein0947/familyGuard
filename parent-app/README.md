# FamilyGuard AI — Parent app (Flutter)

Phase 5. Flutter 3.32 / Dart 3.8, Riverpod, go_router, `http`, `flutter_secure_storage` (Android Keystore-backed).
Talks to the Phase 4 backend. The same code targets Android (primary) and web (used here for testing); iOS is a later `flutter create --platforms ios` away.

## Run
```
# 1. backend (see documentation/api/PHASE-4-API.md)
cd backend && docker compose up -d db && npx prisma migrate deploy && npm run build
CORS_ORIGINS=http://localhost:8081 npm start          # CORS is only needed for the web build

# 2. app
cd parent-app && flutter pub get
flutter run -d <android-emulator>                      # defaults to http://10.0.2.2:3000/v1 on Android
flutter run -d chrome --web-port 8081 --dart-define=API_BASE=http://localhost:3000/v1
flutter test && flutter analyze
```
Production builds must use HTTPS: pass `--dart-define=API_BASE=https://…`. Plain http is only allowed in **debug** Android builds (`android/app/src/debug/AndroidManifest.xml`); release builds keep Android's default of blocking cleartext traffic.

Windows note for this tool environment: `flutter` needs `C:\Windows\System32` and Git on `PATH`.

## Structure
```
lib/
  core/      api_client (bearer + single-flight refresh), token_store, theme (Phase 2 tokens), config, format
  state/     models, providers (auth, families, per-child data; per-child data is auto-dispose so it refetches)
  widgets/   StatusChip, TierBadge, UsageRing, MiniBars, SectionCard, ChildPage, empty/error states
  features/  auth · home · apps · schedules · reports · alerts (+ time requests) · devices · settings
test/        api client, status-chip honesty, formatting, apps and auth flows (fake backend)
```

## What each screen does (all wired to the real API)
| Screen | Behaviour |
|---|---|
| Welcome / Register / Login | Guardian declaration required; password >= 10; server errors shown; tokens in secure storage; silent refresh, logout on rejected refresh |
| Home | Today's total vs daily limit (ring), week chart, top apps, restricted count, devices with Strong/Basic badge, pending time-request card, setup prompts |
| Apps | Installed apps with today's usage; Block/Unblock with an idempotency key and double-tap guard; block by package name; **live status chip** that polls every 2 s while a command is open; tap for the command's server/device event timeline |
| Limits | Weekday/weekend daily limit, social and games limits, bedtime, study time; saving sends signed commands and **preserves rules the screen does not edit** |
| Reports | Daily report (total, top app, categories, limit violations, blocked apps, device sync), date navigation, 7-day chart |
| Alerts | Notifications (enforced / failed / request / offline / paired) with unread badge; Time requests screen: approve, give less, decline |
| Devices | Device list with tier and last seen; pairing needs the guardian consent checkbox, shows the one-time code with a live expiry countdown; unpair with confirmation |
| Settings | Timezone (`PATCH /me`), what is collected, what blocking can and cannot do, logout, delete account (password + 14-day grace) |

### The honesty rule in the UI
The chip on an app shows exactly the server's state: **Queued → Sent → Received → Enforced · Strong/Basic**, or **Failed: reason**, **Not confirmed in time**. It never says "Blocked" before the device has reported a verified result (unit-tested for every state). "Sent" is documented in-app as "handed over, not applied".

## Verified
- `flutter analyze`: no issues. `flutter test`: 18 tests pass (API client refresh/rotation/offline/errors, chip honesty for every status, formatting, Apps flow Queued→Sent→Received→Enforced with a fake backend, double-tap, input validation, login and register validation).
- End to end in a browser against the real backend and database: registered via the UI, added a child, created a pairing code (consent gate), then acted as the child device with `curl` (pair, app list, usage). The dashboard showed 2h 20m; blocking TikTok showed **Queued**; as the device polled/acked the chip moved to **Sent**, **Received**, then **Enforced · Strong** on its own; the server refused an EXECUTED claim without `verified: true`. Saving limits and bedtime persisted (180/240 min, 9:30 PM to 6 AM) and queued two commands.

## Not done / limits
1. **No push to the parent app.** Needs Firebase (project + service-account key) and a parent device-token table. Alerts refresh every 15 s while the tab is open and the badge updates on each fetch; nothing arrives when the app is closed.
2. **Android build/run on a device or emulator was not exercised** beyond the build attempt noted in the hand-off message; all interactive verification used the web build. Behaviour on a phone (keyboard, secure storage, back button) should be checked once the child app exists to pair with.
3. **Built since:** weekly/monthly reports with PDF export, rule-based insights, weekly summary notification with an on/off switch in Settings, an Entertainment hours editor (an allowed window for games, social and video; extra windows made elsewhere are preserved on save), removal protection with a family-confirmation flow, and opt-in location sharing (off by default; last-known only, not live tracking; see the Location screen off the Home dashboard).
4. **Not built yet:** the AI assistant and wellbeing score, website-rule editor, category/app-level limit editor beyond social/games, SCHOOL schedule editor (existing ones are preserved on save), inviting a second guardian, subscription purchase, other notification settings, localisation/RTL strings (layout uses start/end-safe widgets, but all copy is English).
4. **Pairing tested with a simulated device** (curl). The real child app is Phase 6.
5. Timezone choices are a fixed list of common zones plus the saved one.
6. Dark/light follow the system; no in-app toggle.

## Phone alerts (Android)

The app rings for alerts, and a child's SOS uses the alarm sound. This needs your own Firebase project (free). Without it
the app builds and runs, and alerts appear only while it is open. Web never gets phone alerts.

1. In the [Firebase console](https://console.firebase.google.com) create a project.
2. Add an **Android app** with package name `com.familyguard.familyguard_parent`.
3. Download `google-services.json` and put it in `parent-app/android/app/`.
4. In Project settings, open **Service accounts** and choose **Generate new private key**.
5. Give that file's contents to the API as `FCM_SERVICE_ACCOUNT_JSON` (raw JSON, or base64 of it) and restart the API.
6. Run the app on a real phone, sign in and allow notifications. The phone must be able to reach your API
   (`--dart-define=API_BASE=...`).

Both files are secrets for this project: do not commit them or send them to anyone.

Logging out stops alerts on that phone. A suspended account is signed out but still receives a child's SOS.
