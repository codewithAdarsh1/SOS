# upload-secrets.ps1 — Reads .env and uploads all required secrets to Cloudflare Workers
# Run once from backend\ after `npx wrangler login`:
#   powershell -File scripts\upload-secrets.ps1

$envFile = Join-Path $PSScriptRoot "..\..\.env"
if (-not (Test-Path $envFile)) {
    Write-Error "ERROR: .env not found at $envFile"
    exit 1
}

# Parse key=value pairs from .env (skip comments and blank lines)
$secrets = @{}
Get-Content $envFile | ForEach-Object {
    if ($_ -match '^\s*([A-Z0-9_]+)\s*=\s*(.+)$') {
        $secrets[$Matches[1]] = $Matches[2].Trim()
    }
}

$required = @(
    "SUPABASE_URL",
    "SUPABASE_SECRET_KEY",
    "VAPID_PUBLIC",
    "VAPID_PRIVATE",
    "VAPID_EMAIL",
    "GROQ_API_KEY",
    "VERIFIER_CODE",
    "RESPONDER_CODE",
    "ADMIN_CODE"
)

$missing = @()
foreach ($key in $required) {
    if (-not $secrets.ContainsKey($key) -or $secrets[$key] -eq '') {
        $missing += $key
    }
}

if ($missing.Count -gt 0) {
    Write-Error "ERROR: Missing secrets in .env: $($missing -join ', ')"
    exit 1
}

Write-Host "Uploading $($required.Count) secrets to Cloudflare Workers..." -ForegroundColor Cyan

$failed = @()
foreach ($key in $required) {
    Write-Host "  → $key" -NoNewline
    $val = $secrets[$key]
    # wrangler secret put reads value from stdin
    $result = $val | npx wrangler secret put $key 2>&1
    if ($LASTEXITCODE -eq 0) {
        Write-Host " ✅" -ForegroundColor Green
    } else {
        Write-Host " ❌  $result" -ForegroundColor Red
        $failed += $key
    }
}

if ($failed.Count -gt 0) {
    Write-Error "FAILED secrets: $($failed -join ', '). Re-run after fixing auth."
    exit 1
} else {
    Write-Host "`nAll secrets uploaded! Now run: npx wrangler deploy" -ForegroundColor Green
}
