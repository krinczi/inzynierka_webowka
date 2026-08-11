[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Audit', 'EmergencyDisable')]
    [string]$Mode,

    [Parameter(Mandatory = $true)]
    [string]$Region,

    [Parameter(Mandatory = $true)]
    [ValidatePattern('^arn:[^:]+:iot:[^:]+:[0-9]{12}:cert/[A-Za-z0-9]+$')]
    [string]$ClaimCertificateArn,

    [string]$ConfirmCertificateId = ''
)

$ErrorActionPreference = 'Stop'
if (-not (Get-Command aws -ErrorAction SilentlyContinue)) {
    throw 'AWS CLI was not found in PATH.'
}

$certificateId = $ClaimCertificateArn.Split('/')[-1]
$description = aws iot describe-certificate `
    --region $Region `
    --certificate-id $certificateId `
    --output json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Could not describe the claim certificate.' }

$policies = aws iot list-principal-policies `
    --region $Region `
    --principal $ClaimCertificateArn `
    --output json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Could not list claim certificate policies.' }

[pscustomobject]@{
    certificateId = $certificateId
    status = $description.certificateDescription.status
    policies = @($policies.policies.policyName)
} | ConvertTo-Json -Depth 4

if ($Mode -eq 'Audit') { return }
if ($ConfirmCertificateId -cne $certificateId) {
    throw 'EmergencyDisable requires an exact, case-sensitive ConfirmCertificateId.'
}

if ($PSCmdlet.ShouldProcess($certificateId, 'Immediately set claim certificate INACTIVE')) {
    aws iot update-certificate `
        --region $Region `
        --certificate-id $certificateId `
        --new-status INACTIVE
    if ($LASTEXITCODE -ne 0) { throw 'Emergency certificate disable failed.' }
    Write-Output 'Claim certificate is INACTIVE. Existing unique device certificates are unaffected.'
}
