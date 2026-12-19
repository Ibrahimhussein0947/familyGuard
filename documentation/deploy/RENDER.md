# Deploying the API to Render

Status: **the image was built and run locally** (migrations applied, `/v1/health` answered ok). The Render dashboard steps below have not been run; correct this
file if Render's screens differ.

**The free plan is for testing only.** A free web service sleeps after about 15 minutes without traffic (commands to phones are delayed, scheduled jobs stop),
and a free database expires after about 30 days. For real families, change both `plan: free` lines in `render.yaml` to a paid plan. Never run more than one
instance of the API (its jobs run inside it).

What gets created from `render.yaml`: a PostgreSQL database `familyguard-db` and a Docker web service `familyguard-api`, both in Frankfurt. The image
(`backend/Dockerfile.render`) applies migrations when it starts, then runs the API.

## Steps

1. **Generate the signing key on your own computer** (never paste it into chat or commit it):
   ```
   node -e "const {generateKeyPairSync}=require('crypto');console.log(Buffer.from(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'})).toString('base64'))"
   ```
   Copy the output and **back it up offline** (password manager plus a printed copy). If it is lost, every paired phone must be re-paired.
2. **Create a Render account** at https://render.com and connect your GitHub account (grant access to the `familyGuard` repository; private repos work).
3. **New, Blueprint.** Choose the repository and the branch that contains `render.yaml` (`parent-app-ui-restyle` until it is merged into `main`).
4. Render lists the database and the web service. It asks for the values marked `sync: false`:
   - `COMMAND_SIGNING_PRIVATE_KEY`: paste the key from step 1.
   - `CORS_ORIGINS`: leave empty for now (set it later if you host the parent app as a website).
5. **Apply.** The first build takes several minutes. Watch the service's **Logs**: you should see `Applying migration ...` and then the API start.
6. **Check it:** open `https://<your-service>.onrender.com/v1/health`. It should answer `{"status":"ok"}`. On the free plan the first request after a
   sleep takes about a minute.
7. **Point the apps at it:** build with `--dart-define=API_BASE=https://<your-service>.onrender.com/v1` (parent app) and set the same address in the child app.

## Updating
Push to the connected branch: Render rebuilds and restarts. Migrations run on start; keep them additive (see `RUNBOOK.md`).

## If it does not start
Open the service's Logs. The API prints every unsafe or missing setting at once (for example a missing `COMMAND_SIGNING_PRIVATE_KEY`).
