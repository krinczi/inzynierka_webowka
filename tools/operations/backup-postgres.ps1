param(
    [string]$OutputDirectory = (Join-Path $PSScriptRoot "..\..\backups"),
    [string]$DatabaseUrl = $env:DATABASE_URL
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($DatabaseUrl)) {
    throw "DATABASE_URL is not set. The script never stores database credentials in the repository."
}
if (-not (Get-Command pg_dump -ErrorAction SilentlyContinue)) {
    throw "pg_dump was not found in PATH. Install PostgreSQL client tools first."
}
if (-not (Get-Command pg_restore -ErrorAction SilentlyContinue)) {
    throw "pg_restore was not found in PATH. Install PostgreSQL client tools first."
}

$uri = [System.Uri]$DatabaseUrl
$userInfo = $uri.UserInfo.Split(':', 2)
if ($uri.Scheme -notin @('postgres', 'postgresql') -or $userInfo.Count -ne 2) {
    throw "DATABASE_URL must be a PostgreSQL URL containing user and password."
}

New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupPath = Join-Path $OutputDirectory "iot-manager-$timestamp.dump"
$previousPassword = $env:PGPASSWORD

try {
    $env:PGPASSWORD = [System.Uri]::UnescapeDataString($userInfo[1])
    $arguments = @(
        '--host', $uri.Host,
        '--port', $uri.Port,
        '--username', [System.Uri]::UnescapeDataString($userInfo[0]),
        '--dbname', $uri.AbsolutePath.TrimStart('/'),
        '--format', 'custom',
        '--no-owner',
        '--no-privileges',
        '--file', $backupPath
    )
    & pg_dump @arguments
    if ($LASTEXITCODE -ne 0) { throw "pg_dump failed with exit code $LASTEXITCODE." }

    & pg_restore --list $backupPath | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Backup verification failed with exit code $LASTEXITCODE." }

    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $backupPath).Hash.ToLowerInvariant()
    Write-Output "Backup verified: $backupPath"
    Write-Output "SHA256: $hash"
}
finally {
    $env:PGPASSWORD = $previousPassword
}
