# One-command local run on Windows: Postgres (Docker) + backend API + parent app in Chrome.
# Needs: Node 22, Docker Desktop (running), Flutter 3.32, Chrome. Local development only.
# Run from PowerShell:  powershell -ExecutionPolicy Bypass -File .\run-local.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
foreach ($c in 'node','npm','docker','flutter') {
  if (-not (Get-Command $c -ErrorAction SilentlyContinue)) { throw "Missing '$c'. See README.md for what to install." }
}
docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker is not running. Start Docker Desktop and retry.' }

Set-Location "$root\backend"
Write-Host '==> Starting database'
docker compose up -d db
do {
  Start-Sleep 2
  $cid = docker compose ps -q db
  $health = docker inspect -f '{{.State.Health.Status}}' $cid 2>$null
} until ($health -eq 'healthy')

Write-Host '==> Preparing backend'
if (-not (Test-Path node_modules)) { npm ci }
$env:DATABASE_URL = 'postgresql://familyguard:familyguard_dev@localhost:5433/familyguard'
npx prisma migrate deploy
npm run build

Write-Host '==> Starting backend on :3000 (log: backend\backend.log)'
$env:CORS_ORIGINS = 'http://localhost:8081,http://localhost:8082'; $env:FG_DISABLE_THROTTLE = '1'; $env:PORT = '3000'
$backend = Start-Process -FilePath node -ArgumentList 'dist/main.js' -PassThru -NoNewWindow `
  -RedirectStandardOutput backend.log -RedirectStandardError backend.err.log
try {
  $ok = $false
  1..30 | ForEach-Object {
    if (-not $ok) {
      try { Invoke-WebRequest http://localhost:3000/v1/me -UseBasicParsing | Out-Null }
      catch { if ($_.Exception.Response.StatusCode.value__ -eq 401) { $ok = $true } else { Start-Sleep 1 } }
    }
  }
  if (-not $ok) { throw 'Backend did not start; see backend\backend.log' }

  Write-Host '==> Starting parent app (Chrome opens at http://localhost:8081). Press q to stop.'
  Set-Location "$root\parent-app"
  flutter pub get
  flutter run -d chrome --web-port 8081 --dart-define=API_BASE=http://localhost:3000/v1
} finally {
  if ($backend -and -not $backend.HasExited) { Stop-Process -Id $backend.Id -Force }
  Write-Host 'Database is still running. Stop it with: cd backend; docker compose down'
}
