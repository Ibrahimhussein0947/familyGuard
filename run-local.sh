#!/usr/bin/env bash
# One-command local run: Postgres (Docker) + backend API + parent app in Chrome.
# Needs: git, Node 22, Docker (running), Flutter 3.32, Chrome. Local development only.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
for c in node npm docker flutter; do
  command -v "$c" >/dev/null || { echo "Missing '$c'. See README.md for what to install."; exit 1; }
done
docker info >/dev/null 2>&1 || { echo "Docker is not running. Start Docker Desktop and retry."; exit 1; }

cd "$ROOT/backend"
echo "==> Starting database"
docker compose up -d db
until [ "$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q db)" 2>/dev/null)" = "healthy" ]; do sleep 2; done

echo "==> Preparing backend"
[ -d node_modules ] || npm ci
export DATABASE_URL="postgresql://familyguard:familyguard_dev@localhost:5433/familyguard"
npx prisma migrate deploy
npm run build

echo "==> Starting backend on :3000 (log: backend/backend.log)"
CORS_ORIGINS=http://localhost:8081,http://localhost:8082 FG_DISABLE_THROTTLE=1 PORT=3000 npm start > backend.log 2>&1 &
BACKEND_PID=$!
trap 'echo; echo "Stopping backend"; kill $BACKEND_PID 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/v1/me || true)
  [ "$code" = "401" ] && break
  sleep 1
done
[ "$code" = "401" ] || { echo "Backend did not start; see backend/backend.log"; exit 1; }

echo "==> Starting parent app (Chrome opens at http://localhost:8081). Press q or Ctrl+C to stop."
cd "$ROOT/parent-app"
flutter pub get
flutter run -d chrome --web-port 8081 --dart-define=API_BASE=http://localhost:3000/v1
echo "Database is still running. Stop it with: (cd backend && docker compose down)"
