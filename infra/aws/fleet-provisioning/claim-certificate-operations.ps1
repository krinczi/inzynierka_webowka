[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Audit', 'ValidateRotation', 'EmergencyDisable')]
    [string]$Mode,

    [Parameter(Mandatory = $true)]
    [string]$Region,

    [Parameter(Mandatory = $true)]
    [ValidatePattern('^arn:[^:]+:iot:[^:]+:[0-9]{12}:cert/[A-Za-z0-9]+$')]
    [string]$ClaimCertificateArn,

    [ValidatePattern('^$|^arn:[^:]+:iot:[^:]+:[0-9]{12}:cert/[A-Za-z0-9]+$')]
    [string]$ReplacementClaimCertificateArn = '',

    [string]$ExpectedPolicyName = '',

    [string]$ConfirmCertificateId = ''
)

$ErrorActionPreference = 'Stop'
if (-not (Get-Command aws -ErrorAction SilentlyContinue)) {
    throw 'AWS CLI was not found in PATH.'
}

function Get-ClaimSummary([string]$CertificateArn) {
    $id = $CertificateArn.Split('/')[-1]
    $description = aws iot describe-certificate `
        --region $Region `
        --certificate-id $id `
        --output json | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0) { throw "Could not describe claim certificate $id." }

    $policies = aws iot list-principal-policies `
        --region $Region `
        --principal $CertificateArn `
        --output json | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0) { throw "Could not list policies for claim certificate $id." }

    return [pscustomobject]@{
        certificateArn = $CertificateArn
        certificateId = $id
        status = $description.certificateDescription.status
        policies = @($policies.policies.policyName)
    }
}

$current = Get-ClaimSummary $ClaimCertificateArn
$certificateId = $current.certificateId

if ($Mode -eq 'ValidateRotation') {
    if ([string]::IsNullOrWhiteSpace($ReplacementClaimCertificateArn)) {
        throw 'ValidateRotation requires ReplacementClaimCertificateArn.'
    }

    $replacement = Get-ClaimSummary $ReplacementClaimCertificateArn
    if ($replacement.certificateId -ceq $current.certificateId) {
        throw 'The current and replacement claim certificates must be different.'
    }
    if ($replacement.status -cne 'ACTIVE') {
        throw 'The replacement claim certificate must be ACTIVE.'
    }
    if ($replacement.policies.Count -ne 1) {
        throw 'The replacement claim certificate must have exactly one restricted claim policy.'
    }
    if (-not [string]::IsNullOrWhiteSpace($ExpectedPolicyName) -and
        $replacement.policies[0] -cne $ExpectedPolicyName) {
        throw 'The replacement claim certificate does not use ExpectedPolicyName.'
    }

    [pscustomobject]@{
        rotationValidated = $true
        current = $current
        replacement = $replacement
        nextStep = 'Build and canary-test a factory image containing the replacement claim credential.'
    } | ConvertTo-Json -Depth 6
    return
}

$current | ConvertTo-Json -Depth 4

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
