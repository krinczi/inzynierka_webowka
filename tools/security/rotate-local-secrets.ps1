param(
    [string]$EnvironmentFile = (Join-Path $PSScriptRoot "..\..\.env")
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $EnvironmentFile)) {
    throw "Environment file does not exist: $EnvironmentFile"
}

function New-Secret {
    $bytes = New-Object byte[] 48
    $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $generator.GetBytes($bytes)
        return [Convert]::ToBase64String($bytes)
    }
    finally {
        $generator.Dispose()
    }
}

$keys = @('JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'IOT_INGEST_SECRET')
$lines = [System.Collections.Generic.List[string]]::new()
$lines.AddRange([string[]](Get-Content -LiteralPath $EnvironmentFile))

foreach ($key in $keys) {
    $replacement = "$key=$(New-Secret)"
    $index = -1
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match "^$([Regex]::Escape($key))=") {
            $index = $i
            break
        }
    }
    if ($index -ge 0) {
        $lines[$index] = $replacement
    }
    else {
        $lines.Add($replacement)
    }
}

$lines | Set-Content -LiteralPath $EnvironmentFile -Encoding utf8
Write-Output "Rotated: $($keys -join ', '). Secret values were not printed."
