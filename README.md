# familyGuard

Parent-controlled screen-time app: a NestJS + PostgreSQL backend (`backend/`), a Flutter parent app (`parent-app/`), an Android child app (`child-android/`) and a staff admin panel (`admin-web/`, see its README).

## Quick start (local, development only)
Install: Git, Node 22, Docker (running), Flutter 3.32, Google Chrome. Then from the repo root:

```bash
./run-local.sh                                        # Mac / Linux
powershell -ExecutionPolicy Bypass -File .\run-local.ps1   # Windows
```

It starts the database, applies migrations, builds and starts the API on `:3000`, and opens the parent app in Chrome at http://localhost:8081. Create an account (guardian box ticked, password of 10+ characters) and add a child.
Without a paired child phone the Apps, Reports and Alerts screens stay mostly empty. Pairing a phone needs the Android app in `child-android/`.

Stop with `Ctrl+C` (or `q` in the Flutter prompt), then `cd backend && docker compose down` to stop the database.

## Tests
```bash
cd backend && docker compose up -d db && npx prisma migrate deploy && npm test   # needs the database up
cd parent-app && flutter analyze && flutter test
```
Details for each part: `parent-app/README.md`, `documentation/`.

## Restricted networks
Flutter web fetches its CanvasKit renderer from `www.gstatic.com` by default. If that host is blocked the page stays blank; build with `flutter build web --no-web-resources-cdn --dart-define=API_BASE=http://localhost:3000/v1` and serve `build/web`.
