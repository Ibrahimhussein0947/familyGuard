# FamilyGuard AI — Phase 1: System Architecture & Roadmap

Status: planning only. No product code exists yet. Nothing below is claimed as "working" until it is verified on a real device (see the Phase 0 gate).

---

## 1. Honest feasibility summary (read first)

| Capability | Ordinary Android install | Needs special provisioning |
|---|---|---|
| App usage stats (UsageStatsManager) | Yes, after user grants "Usage access" in Settings | – |
| Screen-time totals, per-app time, launches | Yes (same permission) | – |
| Show limits / bedtime / requests UI to the child | Yes | – |
| Block an app **by overlaying a lock screen** when it comes to foreground | Partially: needs Usage access + "Display over other apps" (or an AccessibilityService). Detectable and bypassable by a determined child (uninstall, force-stop, revoke permission) | – |
| **Real suspension** of another app (`DevicePolicyManager.setPackagesSuspended`) | **No** | **Yes: Device Owner** (or Profile Owner on managed profile, with narrower scope) |
| Prevent uninstall of FamilyGuard / block factory reset / disable safe mode | No | Yes: Device Owner |
| Website filtering in all browsers | **Not possible** | See §6.4 |
| Silent enforcement without child awareness | **Not allowed, and we will not build it** | – |

Consequence: the product ships with **two enforcement tiers**, and the parent UI shows which tier each device is on:

- **Tier A – Standard mode** (any Android 8+ phone): monitoring, limits, bedtime, overlay-based blocking. Labelled "Soft enforcement – can be bypassed".
- **Tier B – Managed mode** (Device Owner): true app suspension, uninstall protection, VPN lock-on. Labelled "Strong enforcement". Requires provisioning on a fresh/factory-reset device (QR code or `adb dpm set-device-owner` for development).

Important Tier B limitation: Device Owner needs a **factory-reset or never-set-up device** (Android 9+ no longer allows setting it after accounts are added, except via adb on test devices). That is a real adoption barrier for consumers and a good fit for **school/business** devices. The consumer path (Tier A + Family Link-style honesty) must therefore be good on its own.

Play Store policy: AccessibilityService for parental control and `QUERY_ALL_PACKAGES` both require a Play Console declaration. Apps in this category are scrutinized; plan distribution (Play vs. direct APK/enterprise) as an explicit decision in Phase 12.

---

## 2. Technology decisions

| Layer | Choice | Why / notes |
|---|---|---|
| Parent app | Flutter (Dart), Riverpod, go_router, fl_chart, `pdf` package | One codebase, iOS-ready later |
| Child app | Native Kotlin, Jetpack Compose, Room, WorkManager, Retrofit/OkHttp, Hilt | Needs UsageStatsManager, DPM, FCM, foreground services |
| Backend | Node.js 20 + **NestJS** (Express under the hood) in TypeScript | You proposed Express; NestJS gives modules matching your 14-module list, DI, guards (RBAC), validation pipes. If you prefer plain Express, say so now — it is a cheap decision today and expensive later |
| DB | PostgreSQL 16 + Prisma | Migrations, typed queries |
| Cache/queue | Redis + BullMQ | Command retries/expiry, rate limiting, report jobs |
| Push | Firebase Cloud Messaging (data messages, high priority) | Wake-up hint only, never proof of delivery |
| Auth | JWT access (15 min) + rotating refresh tokens (hashed in DB, reuse detection); Argon2id passwords | Devices get separate device credentials |
| AI engine | Python 3.12, FastAPI service, pandas, scikit-learn | Phase 10 only. LLM assistant uses tool-calls against authorized DB queries (no free-text invention) |
| Admin | React + Vite web dashboard | Phase 12 |
| Infra | Docker Compose (dev), single cloud region (prod), managed Postgres/Redis, GitHub Actions CI | |

---

## 3. High-level architecture

```
 ┌────────────────┐   HTTPS/REST (JWT)    ┌──────────────────────────┐   ┌──────────────┐
 │ Parent app     │ ────────────────────► │ Backend (NestJS)         │◄─►│ PostgreSQL   │
 │ (Flutter)      │ ◄──── FCM notif ───── │  auth · families · cmds  │   └──────────────┘
 └────────────────┘                       │  usage · reports · notif │   ┌──────────────┐
                                          │  billing · admin         │◄─►│ Redis/BullMQ │
 ┌────────────────┐   HTTPS (device JWT)  │                          │   └──────────────┘
 │ Child app      │ ────────────────────► │                          │   ┌──────────────┐
 │ (Kotlin)       │ ◄── FCM data ping ─── │                          │──►│ FCM          │
 │  Room · WM ·   │                       └────────────┬─────────────┘   └──────────────┘
 │  UsageStats ·  │                                    │ internal HTTP
 │  DPM/overlay   │                       ┌────────────▼─────────────┐
 └────────────────┘                       │ AI engine (FastAPI)      │
                                          └──────────────────────────┘
```

Design principles:

1. **The server is the source of truth for policy; the device is the source of truth for enforcement state.** Policy flows down, enforcement results and usage flow up.
2. **Pull-after-ping.** FCM only says "you have something". The device then calls `GET /device/commands/pending`, and reports status itself. Devices also poll via WorkManager (every ~15 min) in case FCM is delayed or blocked.
3. **Policy snapshot on device.** The child app stores the full signed policy (limits, schedules, blocked apps, website rules) in Room and enforces it offline.
4. **Honest status model.** The parent UI never shows "Blocked" unless the device reported `EXECUTED` with a verification result.

---

## 4. Remote command architecture

State machine:

```
PENDING ──(FCM sent / device fetched)──► SENT ──(device ack)──► RECEIVED ──► EXECUTED
   │                                        │                        └────► FAILED (reason code)
   └──────────── expires_at passed ─────────┴────────────────────────────► EXPIRED
```

- `SENT` = server handed it to FCM or served it to the device. It does **not** imply receipt.
- `RECEIVED` = device explicitly acked with command id (idempotent).
- `EXECUTED` = device applied it **and verified** (e.g., `isPackageSuspended(pkg) == true`, or overlay-guard registered for that package in Tier A). Result carries `enforcement_tier`.
- `FAILED` = device-reported error with code (`NOT_DEVICE_OWNER`, `PERMISSION_REVOKED`, `PACKAGE_NOT_INSTALLED`, …).
- `EXPIRED` = no terminal state before `expires_at`; parent is notified.
- Retries: BullMQ re-sends FCM with backoff (1m, 5m, 15m, 1h) until expiry. Max attempts stored.
- Duplicate protection: client-supplied `idempotency_key` per parent action; unique index `(device_id, idempotency_key)`; device ignores already-applied `command_id`.
- Supersession: a newer BLOCK/UNBLOCK for the same (device, package) marks older pending ones `EXPIRED(superseded)`.
- Authenticity: commands are **signed by the server** (Ed25519); the device verifies signature, `device_id`, and `expires_at` before acting, so a compromised push channel cannot forge a block.
- Command types: `BLOCK_APPLICATION`, `UNBLOCK_APPLICATION`, `UPDATE_SCREEN_TIME_LIMIT`, `UPDATE_BEDTIME`, `UPDATE_WEBSITE_RULE`, `REQUEST_USAGE_SYNC`, plus later `UNPAIR_DEVICE`.

---

## 5. Pairing & trust model

1. Parent creates a child profile and taps "Add device" → server issues a one-time pairing code (6 digits + QR, 10-min expiry, single use, rate-limited, bound to child profile).
2. Child app enters/scans the code. **The child (or whoever holds the phone) must see a consent screen** listing exactly what is monitored and what the parent can do, and accept.
3. Server creates the device record and issues a device credential (refresh-token style, stored in Android Keystore-backed encrypted storage) and registers the FCM token and the server's public signing key.
4. Parent receives a "new device paired" notification (and other guardians in the family do too) — this limits abuse by someone silently pairing a device.
5. Child app always shows a persistent, visible notification while monitoring. Child can see everything the parent can see about usage, and can view/trigger "request more time".
6. Safeguards against abuse: multi-guardian visibility, audit log of every policy change visible to both guardians, no hidden-icon mode, no message/keystroke/browsing-content collection, age gate (child under 13: parental consent flow; 16+: child must re-consent, with parent-visible warning), and an unpair flow.

---

## 6. Major technical challenges

### 6.1 Remote app blocking (highest risk)
Approaches evaluated:
- **Device Owner + `setPackagesSuspended`** — real, OS-enforced, shows the standard "app paused" dialog. Needs provisioning. Also `setApplicationHidden`, `setUninstallBlocked`.
- **Overlay guard** (UsageStats foreground detection + `SYSTEM_ALERT_WINDOW` / activity launched on top) — works on ordinary devices; latency ~0.5–1 s; bypassable.
- **AccessibilityService** — more reliable foreground detection, but sensitive permission; use only if overlay detection proves inadequate and only with a clear user-facing disclosure. Never read screen content.
- **Work profile (Profile Owner)** — good for school/BYOD, not for whole-phone control.

Mitigation: **Phase 0 proof of concept** (see §10) before building anything else.

### 6.2 Background reliability
OEMs (Xiaomi, Huawei, Samsung, Oppo) kill background apps. Use a foreground service (usage-guard) only while enforcement requires it, WorkManager for periodic sync, battery-optimization exemption request with explanation, and a "device health" screen. Parent sees `last_seen_at` and a disconnect alert after N minutes.

### 6.3 Accurate screen time
`UsageStatsManager.queryEvents` (ACTIVITY_RESUMED/PAUSED) is more accurate than `queryUsageStats` aggregates. Handle day boundaries, device time changes, multi-user, app in split-screen. Store per-app daily rows, upload in batches with idempotent upserts keyed `(device_id, date, package)`.

### 6.4 Website filtering — real limits
- Browser-agnostic filtering requires a local **VpnService DNS filter** (domain-level only; HTTPS paths invisible; DoH/private DNS in a browser can bypass it; user must accept the system VPN consent dialog; conflicts with a user's own VPN).
- Device Owner can set **Always-on VPN** and Private DNS lock, making it much stronger (Tier B).
- Chrome-only controls via managed configurations (URLBlocklist/URLAllowlist, ForceSafeSearch) are available **only** under device management.
- We will not claim "all browsers, all apps". UI states the active method and its coverage.
- Delivered in a later phase after the core loop works; scoped as "DNS-level domain blocking".

### 6.5 Offline operation
Room stores policy snapshot + usage events + outbox of unsent acks. Local rules engine evaluates limits and schedules without the network. Sync is idempotent; server accepts late-arriving data using device timestamps with clock-skew checks.

### 6.6 Privacy / policy compliance
Data minimization (package names, durations, launch counts only — no content). Retention: raw usage 90 days, aggregates 24 months, configurable. Account deletion cascades. COPPA/GDPR-K consent records stored. Play Console declarations for Usage Access, Accessibility (if used), `QUERY_ALL_PACKAGES`.

### 6.7 Time-limit enforcement integrity
Child could change device clock. Mitigation: record server time on each sync, detect large skew, flag "clock tampering suspected" to parent (not auto-punish).

---

## 7. Database design overview (PostgreSQL)

Full DDL arrives in Phase 3. Entities and key relationships:

```
users ──1:1── parent_profiles
users ──N:M── family_accounts   (via family_members: role OWNER|GUARDIAN)
family_accounts ──1:N── child_profiles ──1:N── devices
devices ──1:N── device_pairings, installed_applications, application_usage,
                remote_commands ──1:N── command_execution_logs
child_profiles ──1:N── screen_time_limits, application_restrictions,
                       website_restrictions, schedules, additional_time_requests,
                       daily_reports, weekly_reports, monthly_reports, ai_recommendations
users ──1:N── notifications, audit_logs, refresh_tokens
family_accounts ──1:N── subscriptions ──N:1── subscription_plans
```

Key design points:
- UUID v7 primary keys; `created_at/updated_at` everywhere; soft-delete only where retention requires it.
- Added tables beyond your list: `family_members`, `refresh_tokens`, `device_credentials`, `consent_records`, `app_categories`.
- `remote_commands`: `status` enum, `idempotency_key`, `expires_at`, `attempts`, `payload jsonb`, `signature`, `result jsonb`; indexes on `(device_id, status)`, `(expires_at) WHERE status IN ('PENDING','SENT','RECEIVED')`, unique `(device_id, idempotency_key)`.
- `application_usage`: unique `(device_id, usage_date, package_name)`; partition by month once volume justifies it.
- `schedules`: type (`BEDTIME|STUDY|SCHOOL|ENTERTAINMENT`), days bitmask, start/end local time + timezone.
- `screen_time_limits`: scope (`DEVICE|APP|CATEGORY`), `weekday_minutes`, `weekend_minutes`.
- Check constraints for ranges (minutes 0–1440), enum types, FK `ON DELETE CASCADE` along family → child → device chain.
- Row-level authorization is enforced in the service layer by family membership; optional Postgres RLS in hardening phase.

---

## 8. Backend module map

`auth` · `users` · `families` · `children` · `devices` (+ pairing) · `applications` · `screen-time` (usage ingest + limits + schedules) · `restrictions` (app + website) · `commands` · `notifications` · `reports` · `ai` · `billing` · `admin` · shared: `audit`, `common` (guards, interceptors), `queue`.

API conventions: `/v1`, REST, JSON, OpenAPI generated, cursor pagination, problem+json errors, separate auth realms (`parent`, `device`, `admin`), rate limits per IP + per account + per device.

---

## 9. Subscription model

Plans: FREE / FAMILY / PREMIUM / BUSINESS-SCHOOL, stored in `subscription_plans` with a feature-flag JSON. Rule: **safety baseline is never paywalled** — bedtime, basic limits, and app blocking for the first child stay free; payment gates convenience and scale (more children, long history, PDF export, AI, institutional features). Billing via Google Play Billing / Stripe behind a `billing` module; entitlement checks in one guard.

---

## 10. Development roadmap

Your order is sound, with one addition: **Phase 0 comes first and gates everything.**

| Phase | Goal | Exit criteria (must be verified, not assumed) |
|---|---|---|
| **0 – Blocking PoC** | Minimal Kotlin app on a test phone: (a) usage stats read, (b) overlay-guard block, (c) Device Owner via adb → `setPackagesSuspended` on a chosen app, triggered by a hard-coded FCM message | Block TikTok/any test app on a real device; measure latency and bypass paths; decision recorded on Tier A/B scope |
| 1 – Architecture | This document | Approved decisions in §11 |
| 2 – UI/UX | Wireframes + design tokens (navy/white, rounded cards) for parent, child, admin | Clickable Flutter/Figma prototype |
| 3 – Database | Prisma schema, migrations, seed | `prisma migrate` + seed run clean in Docker |
| 4 – Backend | Auth, families, children, pairing, commands lifecycle, usage ingest | Automated tests incl. command state machine, authz |
| 5 – Parent app | Auth, dashboard, child/device mgmt, block/unblock UI with real status | End-to-end against local backend |
| 6 – Child app | Pairing + consent, FCM, Room, sync | Pair a real device |
| 7 – Monitoring | Usage collection, limits, schedules, offline queue | Numbers match Digital Wellbeing within tolerance |
| 8 – Remote restriction | Productionize Tier A/B enforcement + acknowledgements | Parent sees PENDING→EXECUTED on real device; failure & expiry paths tested |
| 9 – Reports & notifications | Daily/weekly/monthly, PDF export, push | Reports reconcile with raw data |
| 10 – AI | Rule-based insights → score → forecasting → grounded assistant | Every answer traceable to queried rows |
| 11 – Security testing | Threat model, pen-test checklist, dependency audit | Findings fixed or accepted in writing |
| 12 – Deploy & commercialize | CI/CD, infra, billing, admin dashboard, store compliance | Staging → prod runbook |

---

## 11. Decisions needed from you before Phase 2/3

1. **NestJS vs. plain Express.** Recommendation: NestJS (TypeScript).
2. **Phase 0 PoC first.** Recommendation: yes. Do you have an Android test phone you can factory-reset (needed for Device Owner)? An emulator can test Device Owner via adb, but not OEM background-kill behavior.
3. **Initial market / languages** (affects consent flows, Arabic/RTL support, and COPPA vs. GDPR emphasis).
4. **Distribution:** Play Store vs. direct APK for early pilots.
5. **Local dev stack:** Do you have Docker, Node 20, Flutter SDK, and Android Studio installed on this machine?

## 12. Planned repository layout

Matches your spec: `parent-app/`, `child-android/`, `backend/`, `admin-dashboard/`, `ai-engine/`, `documentation/{architecture,database,api,security,deployment}/`, plus `poc/` for Phase 0.
