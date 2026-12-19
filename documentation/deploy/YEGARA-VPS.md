# Deploying the API to a VPS (Yegara or any Linux server)

Status: **written, not yet run on a real server.** The compose file and Caddyfile were validated locally, but the first real deploy is the test.
Correct this file with whatever differs, and commit the fix.

You need: a Linux VPS (Ubuntu 22.04/24.04 or Debian 12, **2 GB RAM or more**, SSH access), and a **domain name** you can edit DNS for
(for example `api.yourdomain.com`). HTTPS needs a domain; an IP address alone will not get a certificate.

## What runs on the server

| Container | What it does |
|---|---|
| `db` | PostgreSQL 16, data in a Docker volume, **not reachable from the internet** |
| `migrate` | Applies database migrations once per deploy, then exits. The API starts only if it succeeds |
| `api` | The FamilyGuard API. **Exactly one copy** (the scheduled jobs run inside it) |
| `caddy` | Public ports 80/443, gets and renews the HTTPS certificate, forwards to the API |

All files are in `deploy/vps/`.

## If the server already runs a web server (Caddy, nginx, Apache)

Check with `ss -tlnp | grep -E ':80 |:443 '`. If something already holds ports 80 and 443, **do not start the bundled Caddy** (it would
fail, and must never replace the existing one). Use the existing web server as the front door instead. Differences from the steps below:

- **Step 2:** install Docker, but **skip the `ufw` line** if the server's firewall is already set up for the other app. Docker is safe
  here: the API listens on `127.0.0.1:3100` only, so it is not exposed to the internet by itself.
- **Step 5:** run `docker compose up -d --build` exactly as written (no `--profile with-caddy`). Check port 3100 is free first:
  `ss -tlnp | grep 3100` should print nothing (otherwise set `API_PORT` in `.env`).
- **Instead of the bundled Caddy**, add one block to the server's own Caddy config (`/etc/caddy/Caddyfile` on a standard install):
  ```
  api.yourdomain.com {
  	encode zstd gzip
  	reverse_proxy 127.0.0.1:3100
  }
  ```
  Back it up first (`cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak`), check it (`caddy validate --config /etc/caddy/Caddyfile`),
  then **reload, not restart**, so the other app is not interrupted: `systemctl reload caddy`.
  With nginx or Apache, proxy the same name to `http://127.0.0.1:3100` and set `X-Forwarded-For` (the API runs with `TRUST_PROXY=1`).
- **No domain yet:** use `<ip-with-dashes>.sslip.io` (for `162.35.45.132` that is `162-35-45-132.sslip.io`) as the name in the block above.
  Caddy gets a real certificate for it. Move to a real domain before real users: the address is built into the apps.
- **Low memory (2 GB or less shared with another app):** building the image can run out of memory. Add swap first:
  `fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile`
  (add `/swapfile none swap sw 0 0` to `/etc/fstab` to keep it after a reboot). Running the stack afterwards needs about 1 GB.

## Steps

### 1. Point your domain at the server
In your domain's DNS, add an **A record**: name `api` (or whatever you chose), value = the VPS's public IP. Wait a few minutes.
Check from your computer: `nslookup api.yourdomain.com` shows the VPS IP.

### 2. Log in and prepare the server
```
ssh root@YOUR_SERVER_IP
```
Install Docker (official script, run on the server):
```
curl -fsSL https://get.docker.com | sh
```
Open only the ports you need (SSH, HTTP, HTTPS):
```
ufw allow 22 && ufw allow 80 && ufw allow 443 && ufw --force enable
```
If Yegara's control panel has its own firewall or security group, open 22, 80 and 443 there too.

### 3. Get the code
```
git clone https://github.com/Ibrahimhussein0947/familyGuard.git
cd familyGuard/deploy/vps
```
(These deploy files are on whatever branch they were pushed to. Add `-b <branch>` to the clone until they are merged into `main`.)

### 4. Create the settings file
```
cp .env.example .env
```
Generate the secrets **on the server** and put them in `.env` (`nano .env`):
```
openssl rand -hex 24          # DB_PASSWORD
openssl rand -base64 48       # JWT_SECRET
node -e "..."                 # COMMAND_SIGNING_PRIVATE_KEY, see below
```
No Node on the server? Generate the signing key with Docker instead:
```
docker run --rm node:22-alpine node -e "const {generateKeyPairSync}=require('crypto');console.log(Buffer.from(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'})).toString('base64'))"
```
Fill in `API_DOMAIN` (no `https://`) and, if you serve the parent app as a website, `CORS_ORIGINS` (for example `https://app.yourdomain.com`).

**Back up `COMMAND_SIGNING_PRIVATE_KEY` now**, offline (password manager entry plus a printed copy). If it is lost, every paired phone must be re-paired.

Then lock the file: `chmod 600 .env`

### 5. Start everything
```
docker compose up -d --build
```
The first build takes several minutes. Watch it:
```
docker compose ps
docker compose logs -f api
```
`migrate` should show `Exited (0)`, and `api` should be `Up`. If the API refuses to start, it prints every unsafe or missing setting at once.

### 6. Check it
From your computer, open `https://api.yourdomain.com/v1/health`: it should answer ok. The first request can take a few seconds while
Caddy gets the certificate. If it does not work, run `docker compose logs caddy` (usually DNS has not propagated or port 80/443 is blocked).

### 7. Point the apps at it
- Parent web app: build with `flutter build web --release --dart-define=API_BASE=https://api.yourdomain.com/v1`, host the `build/web` folder anywhere static
  (and put its address in `CORS_ORIGINS`).
- Parent Android app: `flutter build apk --dart-define=API_BASE=https://api.yourdomain.com/v1`.
- Child app: set `apiBase` in the release build to the same address.

### 8. Backups (do this before real users)
A daily database dump, kept off the server too:
```
mkdir -p /root/backups
crontab -e
```
add the line:
```
0 2 * * * cd /root/familyGuard/deploy/vps && docker compose exec -T db pg_dump -U familyguard familyguard | gzip > /root/backups/fg-$(date +\%F).sql.gz && find /root/backups -mtime +14 -delete
```
Copy the dumps to another machine regularly, and **test one restore** before launch. Check whether Yegara offers VPS snapshots as well.

## Updating
```
cd ~/familyGuard && git pull
cd deploy/vps && docker compose up -d --build
```
Migrations run first, then the API restarts. Keep migrations additive (see `RUNBOOK.md`).

## Rolling back
Check out the previous commit (`git checkout <commit>`) and run `docker compose up -d --build` again. Safe if the migration was additive.
Never change `COMMAND_SIGNING_PRIVATE_KEY`.

## Useful commands
| What | Command |
|---|---|
| Status | `docker compose ps` |
| API logs | `docker compose logs -f api` |
| Restart the API | `docker compose restart api` |
| Stop everything | `docker compose down` (the database volume is kept) |

**Never** run `docker compose down -v` (it deletes the database) or scale `api` above 1.

## Known limits
- One server, one database: no automatic failover. The server being down means the API is down; phones retry, so commands are delayed, not lost.
- Updates cause a few seconds of downtime while the API container restarts.
- Monitoring is not set up: add an uptime check on `/v1/health` (see `RUNBOOK.md` section 5).
- Untested on a real server: expect to fix small things on the first run.
