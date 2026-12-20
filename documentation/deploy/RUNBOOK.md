# FamilyGuard deploy runbook (staging to production)

Status: **written, not yet exercised.** No staging environment exists, Docker has not been run on the author's machine, and CI has never run (the project is not in a Git repository yet). Treat every step as untested until a first staging deploy has been done and this file corrected.

## 1. What runs where

| Piece | Where | Notes |
|---|---|---|
| API (`backend`, image target `runtime`) | Container platform behind an HTTPS load balancer | Stateless; port 3000; health `GET /v1/health` |
| Migrations (image target `migrate`) | One-off job before each release | Runs `prisma migrate deploy` |
| PostgreSQL 16+ | Managed service, encryption at rest, TLS, private network | Dedicated least-privilege role for the API |
| Push | Firebase Cloud Messaging | Needs a Firebase project and service account |
| Parent app | Flutter build for Android (and web if wanted) | Build with `--dart-define=API_BASE=https://<api host>/v1` (the default is localhost/10.0.2.2) |
| Child app | Android APK/AAB | Release build must set `apiBase` (the debug default is `10.0.2.2`) |

Single-instance limits (documented in code): the scheduler (`JobsService`, weekly summaries, retention) and rate limiting run in process. **Run exactly one API instance** until they move to Redis/BullMQ, or the jobs will run once per instance (weekly summaries are idempotent; retention and command expiry are safe to repeat; rate limits are per instance).

## 2. First-time setup

1. Create the managed PostgreSQL database, a role for the app, and enable automated backups with point-in-time recovery.
2. Generate secrets (see `backend/.env.production.example`): `JWT_SECRET`, `COMMAND_SIGNING_PRIVATE_KEY`. Store them in the platform secret manager. **Back up the signing key separately and offline**: losing it means every phone has to be re-paired.
3. Set the environment variables from `.env.production.example`. The API refuses to start if any are missing or unsafe, and prints all problems at once.
4. Point DNS at the load balancer and enable TLS (grade A or better, HSTS is already sent by the app).
5. Create the Firebase project, add the service account JSON as `FCM_SERVICE_ACCOUNT_JSON`, and add the Firebase config to both mobile apps.
6. Optional: set `ANTHROPIC_API_KEY` (and `AI_MODEL`) to enable the weekly AI summaries and the optional AI check of unknown websites (`documentation/api/WEB-PROTECTION.md`).
7. Optional: `MEDIA_ENCRYPTION_KEY` (32 random bytes, base64) encrypts remote-camera photos and videos independently of the signing key (`documentation/api/REMOTE-CAMERA.md`). Back it up with the signing key: without it stored media cannot be read.
8. Call controls (`documentation/api/CALL-CONTROLS.md`) need nothing extra on the server: the migration `0020_call_controls` is applied by `docker compose up -d --build`. Call-list entries are deleted after 30 days by the daily retention job. The server needs outbound HTTPS to `api.anthropic.com`. See `documentation/api/PHASE-8-AI-SUMMARY.md`.

## 3. Releasing

1. CI green on the commit (backend tests, image build and scan, Flutter tests, Android unit tests).
2. Deploy to **staging** first. Run the migration job, then start the new API image.
3. Smoke test on staging: register, pair a phone, send a block and see it reach EXECUTED, open a weekly report and a PDF, change a setting.
4. Run the manual items in `documentation/security/THREAT-MODEL-AND-PENTEST.md` section 5 (ZAP baseline, TLS grade).
5. Production: take a database snapshot, run the migration job, deploy the API, watch the logs and `/v1/health` for 10 minutes.

Order matters: **migrate first, then deploy.** Migrations are written to be additive (new column with a default, new table) so the previous API version keeps working during the switch. Keep it that way; a destructive migration needs a two-step release.

## 4. Rollback

- **API only:** redeploy the previous image tag. Safe as long as the migration was additive.
- **Bad migration:** restore the pre-release snapshot (data written since is lost, so decide quickly) or write and apply a corrective migration. There are no automatic down-migrations.
- **Secrets:** never roll back `COMMAND_SIGNING_PRIVATE_KEY`; changing it invalidates every paired phone.

## 5. Monitoring to set up (none exists yet)

- Uptime check on `/v1/health`.
- Alerts on: error rate, p95 latency, database connections, disk, container restarts.
- Business signals already available: `GET /v1/admin/stats` and `GET /v1/admin/command-health` (admin login) show device counts and command success. Alert if commands stay PENDING or FAILED in large numbers.
- Log shipping with retention of at most 30 days. Logs must not contain tokens or pairing codes (current code does not log them; keep it that way).

## 6. Backups and data

- Daily snapshots plus point-in-time recovery, restore tested once before launch (an untested backup is not a backup).
- Retention job (`RetentionService`, 03:00 daily) deletes usage after 90 days, commands after 180, notifications after 90, audit after 2 years, and accounts 14 days after a deletion request.

## 7. Incident basics

- **Suspected token or key leak:** rotate `JWT_SECRET` (logs everyone out, safe). Signing-key rotation is **not implemented** (finding F3); a leaked signing key means re-keying and re-pairing every phone.
- **Bad release:** roll back the API, keep the database.
- **Data breach:** follow the notification duties for your jurisdiction (children's data raises the bar); the audit log (`audit_logs`) records account, pairing and restriction events.

## 8. Store and legal readiness (not done)

- Google Play: the child app uses usage access, overlay, device admin, a VPN service (DNS filter) and `QUERY_ALL_PACKAGES`. Each needs a policy declaration, and the Families/child-data rules apply. Plan for review time and possible rejection of broad permissions.
- Privacy policy and terms (the in-app consent text exists but is not a legal document), data-deletion instructions, a support contact.
- Parental-consent and age rules differ by country; get legal review before launch in each market.

## 9. Phase 12 items still open

- **Production reference data:** app categories and subscription plans are currently created only by the demo seed (`prisma/seed.ts`), which now refuses to run in production because it also creates a demo ADMIN with a published password. Production needs a separate migration or script that inserts just the categories and plans.
- **Billing** (subscription plans exist in the schema; no payment provider or enforcement of plan limits).
- **Admin dashboard** (only two read-only JSON endpoints exist; no UI).
- **Infrastructure as code** and an actual staging environment.
- **Multi-instance support** (Redis-backed scheduler and rate limiting).
- First real run of the CI workflow and Docker image build.
