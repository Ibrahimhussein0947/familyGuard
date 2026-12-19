# Deploying the API to Fly.io

Status: **written, never run.** There is no Fly.io access from the place this was written, so the commands come from
memory of the Fly CLI and may have changed. If one fails, run `fly <command> --help`, fix the step here, and commit the fix.
This guide replaces the generic steps 1 and 2 of `RUNBOOK.md` for Fly.io. Read the runbook's sections on rollback,
monitoring and backups as well.

You need: a Fly.io account with a payment method, `flyctl` installed (`https://fly.io/docs/flyctl/install/`), Docker is **not** needed
(Fly builds the image for you), and a Firebase project if you want push notifications.

## What gets created

| Piece | Fly.io | Why |
|---|---|---|
| API | 1 machine, `shared-cpu-1x`, 1 GB, region `fra` | The scheduled jobs run inside the API, so there must be **exactly one** |
| Database | Fly **Managed Postgres** in `fra` (or an outside managed Postgres) | Backups and TLS handled for you |
| Migrations | `release_command` in `fly.toml` | Runs before each release; a failure stops the deploy |

Never run `fly scale count 2`. Two copies would run every job twice and split the rate limits.

## Steps

All commands run in the `backend` folder.

1. **Log in:** `fly auth login`
2. **Create the app** with a unique name, then put the same name in `app = "..."` in `fly.toml`:
   `fly apps create <your-app-name>`
3. **Create the database** in the same region. Check `fly mpg --help` for the current command, for example:
   `fly mpg create --name familyguard-db --region fra`, then attach it to the app so Fly sets `DATABASE_URL`
   (`fly mpg attach ... --app <your-app-name>`). If you use another provider (Neon, Supabase, a managed Postgres elsewhere), set
   `DATABASE_URL` yourself in step 4. Use a **direct** connection (not a pooler) for migrations, with `sslmode=require`.
4. **Set the secrets.** Generate the two keys on your own computer; do not paste them anywhere else.
   ```
   openssl rand -base64 48
   node -e "const {generateKeyPairSync}=require('crypto');console.log(Buffer.from(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'})).toString('base64'))"
   ```
   The first is `JWT_SECRET`, the second `COMMAND_SIGNING_PRIVATE_KEY`.
   ```
   fly secrets set JWT_SECRET="..." COMMAND_SIGNING_PRIVATE_KEY="..."
   ```
   **Back the signing key up offline now** (a password manager entry plus a printed copy). Losing it means every paired phone must be re-paired.
   Optional secrets, each only if you use the feature:
   - `FCM_SERVICE_ACCOUNT_JSON` — Firebase push (see below)
   - `GOOGLE_CLIENT_IDS` — Sign in with Google
   - `ANTHROPIC_API_KEY` — weekly AI summaries (needs outbound HTTPS to `api.anthropic.com`, which Fly allows)
   - `CORS_ORIGINS` — only if you serve the parent app as a website
5. **Deploy:** `fly deploy`. Fly builds the `fly` stage of the Dockerfile, runs `npx prisma migrate deploy` on a temporary machine,
   then starts the API.
6. **Make sure there is one machine:** `fly status` should list one machine; `fly scale count 1` if not.
7. **Check it:** open `https://<your-app-name>.fly.dev/v1/health`; it should answer ok. Watch `fly logs` for a few minutes. If the
   API refuses to start it prints every unsafe or missing setting at once.
8. **Smoke test** (runbook section 3, step 3): register, pair a phone, send a block and see it reach Enforced, open a report.
9. **Custom domain** (recommended before real users): `fly certs add api.yourdomain.com`, then add the DNS records it prints.
   Build the apps against that address, not the `fly.dev` one, so you can move later without updating phones.

## Pointing the apps at it

- Parent app: `flutter build apk --dart-define=API_BASE=https://api.yourdomain.com/v1` (add `--dart-define=GOOGLE_CLIENT_ID=...` for Google sign-in).
- Child app: set `apiBase` in the release build to the same address (the debug default `10.0.2.2` only works on an emulator).

## Firebase push

1. Create a Firebase project, add the child Android app (its package name) and download `google-services.json` into `child-android/app/`.
   Do not commit it if your repository is public.
2. Project settings, Service accounts, generate a private key. Pass its JSON to Fly without printing it:
   `fly secrets set FCM_SERVICE_ACCOUNT_JSON="$(cat key.json)"`
3. Delete the downloaded key file afterwards.
4. The parent app has no Firebase setup yet, so parents still get alerts inside the app only. Adding it is separate work.

## Updating and rolling back

- **Update:** merge to `main`, then `fly deploy` from `backend/`. Migrations run first. Keep them additive (see the runbook).
- **Roll back the API:** `fly releases` then `fly deploy --image <previous image>`. Safe if the migration was additive.
- **Database backup:** confirm in the provider's dashboard that daily backups and point-in-time recovery are on, and do one test restore before launch.

## Known limits of this setup

- **Short downtime on each deploy.** `strategy = "immediate"` replaces the single machine, so the API is unavailable for a few seconds.
  Phones retry, so commands are only delayed.
- **The `fly` image contains dev dependencies** (the Prisma CLI needs them), so it is larger than the `runtime` image and a security scan
  would report more packages. CI still scans `runtime`. If that matters, run migrations as a separate job from the `migrate` image instead.
- **Cost.** One 1 GB machine plus a managed Postgres is a small monthly bill. Check Fly's current pricing page before you start.
- **Untested.** The first deploy is the test of everything above.
