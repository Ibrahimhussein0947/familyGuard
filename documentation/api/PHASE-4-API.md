# FamilyGuard AI — Phase 4: Backend API

NestJS 11 (Express) + Prisma + PostgreSQL. Base path `/v1`. JSON. All errors are `{statusCode, error|message}`; database errors are mapped to safe codes (never SQL).

## Run it
```
cd backend
npm install
docker compose up -d db && copy .env.example .env && npx prisma migrate deploy && npx tsx prisma/seed.ts
npm run build && npm start          # PORT=3000 by default; compiled with tsc (tsx does not emit decorator metadata, so do not run the server with tsx)
npm test                            # 62 API tests (jest, real PostgreSQL)
npm run test:db                     # 14 database tests
```
Environment: `DATABASE_URL`, `JWT_SECRET` (>= 32 chars, required in production), `COMMAND_SIGNING_PRIVATE_KEY` (base64 PEM Ed25519, required in production; a throwaway key is generated in dev/test), `PORT`, `TRUST_PROXY=1` behind a TLS proxy, `CORS_ORIGINS` (comma-separated allow-list for browser clients such as the parent web build; unset = no cross-origin access; mobile apps do not need it). Generate a signing key: `node -e "const {generateKeyPairSync}=require('crypto');console.log(Buffer.from(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'})).toString('base64'))"`.

## Two auth realms
| Realm | Token | Obtained by | Notes |
|---|---|---|---|
| Parent / admin | JWT `typ=user`, 15 min + rotating refresh token (30 d) | `/auth/register`, `/auth/login` | Checked against the DB on every request (suspension is immediate) |
| Device | JWT `typ=device`, 1 h + rotating refresh (90 d) | `/device/pair` | Device must be `ACTIVE` in the DB, so unpairing cuts access immediately |
A token from one realm is rejected by the other. Refresh-token reuse revokes the whole chain.

## Endpoints
**Parent realm (Bearer user token)**

| Method and path | Purpose |
|---|---|
| POST `/auth/register` `/auth/login` `/auth/refresh` `/auth/logout` | Accounts and sessions. Register requires `guardianConfirmed: true`; password >= 10 chars, Argon2id |
| GET `/me` · PATCH `/me` · POST `/me/delete` · POST `/me/cancel-deletion` | Profile; `PATCH` sets `timezone`/`locale` (added in Phase 5); deletion starts a 14-day grace, then data is purged |
| GET `/families` · GET/POST `/families/:id/children` | Families and child profiles (plan limit enforced: Free = 1 child) |
| GET/DELETE `/children/:id` | Child detail; delete is owner-only |
| POST `/children/:id/pairings` | One-time 6-digit code, 10 min, needs `guardianConsent: true` |
| GET `/children/:id/devices` · DELETE `/devices/:id` | Device list; unpair |
| POST `/children/:id/apps/block` `/apps/unblock` | Block/unblock an app on all the child's devices (optional `Idempotency-Key` header). Returns one command per device |
| PUT `/children/:id/limits` `/schedules` `/websites` | Replace policy; creates `UPDATE_SCREEN_TIME_LIMIT` / `UPDATE_BEDTIME` / `UPDATE_WEBSITE_RULE` commands |
| GET `/children/:id/policy` `/restrictions` `/apps` | Current policy, rules, installed apps |
| GET `/children/:id/usage?from&to` | Per-day totals and per-app totals (range <= 62 days) |
| GET `/children/:id/reports/daily?date` | Daily report (stored per child/date) incl. limit violations |
| GET `/children/:id/commands` · GET `/commands/:id` · POST `/commands/:id/retry` · POST `/devices/:id/sync` | Command status with execution log; retry FAILED/EXPIRED; request a usage sync |
| GET `/children/:id/time-requests` · POST `/time-requests/:id/decision` | Approve (optionally fewer minutes) or decline |
| GET `/notifications` · POST `/notifications/:id/read` `/read-all` | Inbox |
| GET `/plans` · GET `/health` | Public |
| GET `/admin/stats` `/admin/command-health` | ADMIN role; aggregates only |

**Device realm (Bearer device token)**: `POST /device/pair` (no auth; strict rate limit), `/device/auth/refresh`, `/device/heartbeat`, `GET /device/policy` (signed snapshot for offline enforcement), `GET /device/commands/pending`, `POST /device/commands/:id/status`, `POST /device/usage`, `POST /device/apps`, `POST /device/time-requests`.

## Command lifecycle (as implemented)
```
PENDING --(push accepted, or device polls)--> SENT --(device ack)--> RECEIVED --> EXECUTED | FAILED
   \________________ expires_at passes / superseded ________________________________> EXPIRED
```
- A push being accepted only moves a command to `SENT`; **EXECUTED is accepted only from the device and only with `result.verified = true`** (the device must check the effect). `FAILED` needs `result.code`. Devices cannot report PENDING/SENT/EXPIRED.
- Duplicate protection: unique `(device, idempotency key)`; concurrent identical requests produce one command.
- A newer BLOCK/UNBLOCK for the same app, or a newer `UPDATE_*` of the same kind, supersedes older open ones (they become EXPIRED with code `SUPERSEDED`).
- Retry: the sweep (every 30 s) re-pushes unacknowledged commands at 1, 5, 15, 60 min, max 5 attempts; expired ones notify the parent and cannot be acknowledged (409). Parents can retry FAILED/EXPIRED.
- Each command has an **Ed25519 signature** over `{id, deviceId, childId, type, targetPackage, payload, expiresAt}` (canonical JSON). The device verifies it with the public key returned at pairing, checks `deviceId` and `expiresAt`, then acts. The policy snapshot is signed too.
- The database also enforces forward-only transitions (migration 0002).

## Security measures in place
Argon2id hashing; JWT realms; refresh rotation + reuse detection; DB-checked device status; family-membership authorization on every parent route (other families get 404, so ids cannot be probed); `ValidationPipe` with whitelist and `forbidNonWhitelisted` (rejects unknown/privileged fields); rate limits (login 10/min, register 5/min, pairing 5/min, time requests 10/min, 300/min default per IP); helmet headers; same login error for unknown email and wrong password (with timing-equalising hash); audit log for registration, login, pairing, policy changes, deletion; never stores the pairing code (only its hash); consent records for guardian and child; retention job (usage 90 d, commands 180 d, notifications 90 d, audit 24 mo, expired tokens/pairings 30 d, accounts after 14-day grace).

## Tested (62 API tests + 14 DB tests, all passing)
Authentication, token rotation and reuse, deletion; family isolation across every parent route; realm separation; admin role; plan limits; pairing (single use, expiry, consent, rate limit); the full command path with signature verification, idempotency under concurrency, supersession, expiry, retry caps, offline delivery order; usage ingestion bounds and idempotency; reports and limit violations; time requests; retention and account purge; security headers and rate limiting. I also ran the compiled server for real and checked health, plans and a login against the seeded database.

## Not done / limits (stated plainly)
1. **Firebase Cloud Messaging is not implemented.** `PushService` is an interface that currently reports "not handed to a provider", so commands stay PENDING until the device polls `GET /device/commands/pending`. The FCM adapter needs a Firebase project and service-account key; it is planned with the child app in Phase 6. The retry/SENT logic is already tested with a fake provider.
2. **Parent push notifications** (to the parent app) need a parent device-token table that does not exist yet (Phase 5 migration). Notifications are stored and readable through the API only.
3. **Redis/BullMQ is not used yet.** Retries, expiry and retention run in-process on a timer, which is correct for a single instance. Multiple instances need the BullMQ move (the job bodies are unchanged).
4. Only daily reports exist; weekly/monthly reports, PDF export and the AI engine are Phases 9 and 10. Guardian invitations (adding a second parent) and subscription purchase/webhooks are not built; plans are listed and the child limit is enforced.
5. HTTPS is terminated by a reverse proxy at deployment (Phase 12); the app trusts `X-Forwarded-*` only when `TRUST_PROXY=1`.
6. Pairing uses a 6-digit code (10 min, single use, 5 attempts/min/IP). A distributed guesser using many IPs is the residual risk; add a per-child failed-attempt lock or 8 digits if you want more margin.
7. `npm audit` reports a `multer` DoS advisory pulled in by Nest's Express adapter. There are no upload endpoints, so it is not reachable; upgrade when a fixed Nest release is available.
8. Under `tsx` the server would start without decorator metadata and DI would break: always run the compiled build (`npm run build && npm start`).
