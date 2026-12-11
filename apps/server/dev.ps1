# dev.ps1 - Load server/.env into the process environment, then start the backend.
# Usage (in the server\ folder):  .\dev.ps1
# If blocked by execution policy:  powershell -ExecutionPolicy Bypass -File .\dev.ps1
$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

if (Test-Path .env) {
    Get-Content .env | ForEach-Object {
        if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s*$') {
            [Environment]::SetEnvironmentVariable($matches[1], $matches[2], 'Process')
        }
    }
}

if (-not $env:TODOIST_JWT_SECRET) {
    Write-Host '[error] TODOIST_JWT_SECRET is not set. Edit .env first.' -ForegroundColor Red
    exit 1
}

Write-Host ("[dev] db={0} port={1} origin={2} admin={3}" -f `
    $env:TODOIST_DB, $env:PORT, $env:TODOIST_ALLOWED_ORIGIN, $env:TODOIST_ADMIN_EMAIL)
cargo run
