param(
    [Parameter(Mandatory = $true)]
    [string]$BackupPath,
    [string]$DatabaseUrl = $env:DATABASE_URL,
    [switch]$ConfirmRestore
)

$ErrorActionPreference = "Stop"

if (-not $ConfirmRestore) {
    throw "Restore is destructive. Run again with -ConfirmRestore after verifying the target database."
}
if (-not (Test-Path -LiteralPath $BackupPath -PathType Leaf)) {
    throw "Backup does not exist: $BackupPath"
}
if ([string]::IsNullOrWhiteSpace($DatabaseUrl)) {
    throw "DATABASE_URL is not set."
}
if (-not (Get-Command pg_restore -ErrorAction SilentlyContinue)) {
    throw "pg_restore was not found in PATH. Install PostgreSQL client tools first."
}

$uri = [System.Uri]$DatabaseUrl
$userInfo = $uri.UserInfo.Split(':', 2)
if ($uri.Scheme -notin @('postgres', 'postgresql') -or $userInfo.Count -ne 2) {
    throw "DATABASE_URL must be a PostgreSQL URL containing user and password."
}

& pg_restore --list $BackupPath | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw "Backup verification failed. No restore was attempted."
}

$previousPassword = $env:PGPASSWORD
try {
    $env:PGPASSWORD = [System.Uri]::UnescapeDataString($userInfo[1])
    $arguments = @(
        '--host', $uri.Host,
        '--port', $uri.Port,
        '--username', [System.Uri]::UnescapeDataString($userInfo[0]),
        '--dbname', $uri.AbsolutePath.TrimStart('/'),
        '--clean',
        '--if-exists',
        '--no-owner',
        '--no-privileges',
        '--exit-on-error',
        $BackupPath
    )
    & pg_restore @arguments
    if ($LASTEXITCODE -ne 0) {
        throw "pg_restore failed with exit code $LASTEXITCODE."
    }
    Write-Output "Restore completed and pg_restore reported no errors."
}
finally {
    $env:PGPASSWORD = $previousPassword
}
