# FamilyGuard AI — Phase 3: Database

PostgreSQL 16 + Prisma 6. Source of truth: `backend/prisma/schema.prisma` plus three SQL migrations.

## Run it
```
cd backend
npm install
docker compose up -d db            # Postgres on localhost:5433 (dev credentials in docker-compose.yml)
copy .env.example .env
npx prisma migrate deploy          # applies 0001, 0002, 0003
npx prisma generate
npx tsx prisma/seed.ts             # demo data
npm run test:db                    # 14 database tests
```
Demo logins (dev only): `sara@example.com`, `omar@example.com`, `admin@example.com`; password is the `DEMO_PASSWORD` constant in `prisma/seed.ts`.

## Migrations
| File | Purpose |
|---|---|
| `0001_init` | Tables, enums, FKs, unique and normal indexes (generated from the Prisma schema) |
| `0002_constraints` | CHECK constraints, partial unique indexes, command state-machine trigger, append-only log triggers |
| `0003_audit_deletion_safe` | Fix found by the tests: the blanket append-only trigger on `audit_logs` blocked the `SET NULL` update that runs on family/user deletion, so account deletion failed. Now only FK columns may be nulled; everything else stays immutable |

## Entities (29 tables)
Your 23, plus 6 added: `family_members`, `refresh_tokens`, `device_credentials`, `consent_records`, `app_categories`, `time_grants`.

```mermaid
erDiagram
  users ||--o| parent_profiles : has
  users ||--o{ family_members : joins
  family_accounts ||--o{ family_members : has
  family_accounts ||--o{ child_profiles : has
  family_accounts ||--o{ subscriptions : has
  subscription_plans ||--o{ subscriptions : defines
  child_profiles ||--o{ devices : owns
  child_profiles ||--o{ device_pairings : pairs
  child_profiles ||--o{ consent_records : records
  devices ||--o{ device_credentials : authenticates
  devices ||--o{ installed_applications : lists
  devices ||--o{ application_usage : reports
  devices ||--o{ remote_commands : receives
  remote_commands ||--o{ command_execution_logs : logs
  child_profiles ||--o{ screen_time_limits : limited_by
  child_profiles ||--o{ application_restrictions : restricted_by
  child_profiles ||--o{ website_restrictions : filtered_by
  child_profiles ||--o{ schedules : follows
  child_profiles ||--o{ additional_time_requests : asks
  additional_time_requests ||--o{ time_grants : yields
  child_profiles ||--o{ daily_reports : summarised_in
  child_profiles ||--o{ weekly_reports : summarised_in
  child_profiles ||--o{ monthly_reports : summarised_in
  child_profiles ||--o{ ai_recommendations : gets
  app_categories ||--o{ installed_applications : classifies
  users ||--o{ notifications : receives
  users ||--o{ refresh_tokens : holds
  users ||--o{ audit_logs : acts
```

Ownership chain for deletion: `family_accounts → child_profiles → devices → usage / apps / commands / logs` all `ON DELETE CASCADE`. `family_accounts.owner_id` and `remote_commands.issued_by` are `RESTRICT` (a user cannot be deleted while owning a family; account deletion removes the family first). Audit rows are kept with their FKs set to NULL.

## Validation rules enforced in the database
- **Identity:** lowercase email, email shape, birth year only (no full date of birth), exactly one OWNER per family.
- **Limits:** 0–1440 minutes; scope must match its target (DEVICE: none, CATEGORY: category, APP: package); one device limit per child, one per category, one per app.
- **Schedules:** day mask 1–127 (bit0 = Monday), minutes 0–1439, start ≠ end (overnight allowed).
- **Websites:** lowercase bare domain, no scheme, path or spaces. Domain-level only, by design (see Phase 1 filtering limits).
- **Usage:** per-app per-day foreground time 0–24 h; unique `(device, date, package)` so sync batches are idempotent upserts.
- **Commands:**
  - Unique `(device_id, idempotency_key)` blocks duplicates; expiry must be after creation; block/unblock require a target package.
  - Terminal states (EXECUTED, FAILED, EXPIRED) require `completed_at`.
  - **State machine trigger:** status only moves forward (PENDING → SENT → RECEIVED → terminal); terminal states are final.
  - Partial indexes serve "open commands for a device" and "what to expire".
- **Time requests:** one pending request per child; APPROVED/DECLINED require decider and time; request 1–240 min.
- **Pairing:** stores only a hash of the code; an unused hash is unique; attempts counter bounded; expiry after creation.
- **Billing:** at most one live subscription per family; basic safety features listed in every plan's `features.basicSafety`.
- **Logs:** `command_execution_logs` and `audit_logs` are append-only.

## Privacy and retention (policy; enforced by jobs in Phase 4/9)
| Data | Retention |
|---|---|
| `application_usage` raw rows | 90 days, then only daily/weekly/monthly aggregates |
| Reports | 24 months |
| `remote_commands` and logs | 180 days |
| `notifications` | 90 days |
| `audit_logs` | 24 months |
| Expired/used `device_pairings`, revoked tokens | 30 days |
| Account deletion | `users.deletion_requested_at` set, 14-day grace, then family deleted (cascades); audit rows anonymised |
Never stored: message content, browsing content or URLs beyond configured domains, keystrokes, photos, other apps' credentials.

## Tested (14 tests, `backend/tests/db/schema.test.ts`)
Plan seed and gating, email rule, one-owner rule, limit ranges and scope, schedule and domain rules, idempotent usage upsert and bounds, duplicate command key, block target requirement, command state machine (forward-only, terminal final), append-only logs, audit survival on deletion, one pending request, pairing-code uniqueness, cascade delete of a whole family.
All 14 pass. Migrations also applied cleanly to an empty scratch database (29 tables).

## Known limitations and notes
- UUIDs are `gen_random_uuid()` (v4), not v7 as sketched in Phase 1. v7 needs PG 18 or an extension; revisit if index locality becomes a problem.
- `updated_at` is maintained by Prisma (client side), not a DB trigger; raw SQL updates will not bump it.
- `application_usage` is not partitioned yet; plan monthly partitioning once volume justifies it.
- Row-level authorization (family membership) is enforced in the service layer in Phase 4; Postgres RLS is a hardening option for Phase 11.
- Prisma 6 prints a deprecation warning for `package.json#prisma` (seed config); move it to `prisma.config.ts` when upgrading to Prisma 7.
- `prisma migrate reset` is guarded by Prisma against AI-run execution; I did not bypass it.
