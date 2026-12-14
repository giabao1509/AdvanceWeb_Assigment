param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if (!(Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Install Docker Desktop first.' }
function Test-LabDocker {
    try { $labVersion = docker version --format '{{.Server.Version}}' 2>$null; return $LASTEXITCODE -eq 0 }
    catch { return $false }
}
if (!(Test-LabDocker)) {
    $labDockerDesktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (!(Test-Path -LiteralPath $labDockerDesktop)) { throw 'Start Docker Engine first.' }
    Start-Process -FilePath $labDockerDesktop -WindowStyle Hidden
    for ($labAttempt = 0; $labAttempt -lt 60; $labAttempt++) {
        Start-Sleep -Seconds 2
        if (Test-LabDocker) { break }
    }
    if (!(Test-LabDocker)) { throw 'Docker Engine did not become ready. Start it and retry.' }
}
if (!(Test-Path -LiteralPath '.env')) { Copy-Item -LiteralPath '.env.example' -Destination '.env' }
if (Get-Command pnpm.cmd -ErrorAction SilentlyContinue) {
    $env:NODE_OPTIONS = "$env:NODE_OPTIONS --use-system-ca".Trim()
    pnpm.cmd install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) { throw 'pnpm install failed.' }
    pnpm.cmd exec tsx scripts/configure.ts
    if ($LASTEXITCODE -ne 0) { throw 'Environment setup failed.' }
} else {
    if (!(Get-Command node -ErrorAction SilentlyContinue)) { throw 'Install Node.js 24 and pnpm 9.15.4, then retry.' }
    throw 'Install pnpm 9.15.4, then retry.'
}
Write-Host 'Starting YouTube summary, broker, outbox relay and library services...'
docker compose --env-file .env -f infra/docker-compose.yml up -d --build --wait --wait-timeout 180 --remove-orphans
if ($LASTEXITCODE -ne 0) { throw 'Docker startup failed. See README.md for custom HTTPS CA configuration.' }
$labHealth = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/health' -TimeoutSec 15
if ($labHealth.application_version -ne 'Block-09') { throw 'Unexpected application version on port 3000.' }
$labLibrary = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/library/videos' -TimeoutSec 15
Write-Host 'Ready: Summary | Library | Demo Block-09'
Write-Host 'Open: http://127.0.0.1:3000/'
if (!$NoBrowser) { Start-Process 'http://127.0.0.1:3000/' }
