# Claim certificate rotation and emergency response

The shared claim certificate is used only by unprovisioned devices. Provisioned
devices use their unique certificates and are not interrupted when a claim is
disabled.

## Planned rotation

1. Create a new claim certificate outside the repository and attach only the
   restricted Fleet Provisioning claim policy.
2. Verify that the policy contains no ordinary device topics and no IoT control
   plane permissions.
3. Validate that the replacement is active, different from the current claim,
   and has exactly one restricted claim policy:

```powershell
./infra/aws/fleet-provisioning/claim-certificate-operations.ps1 `
  -Mode ValidateRotation -Region eu-north-1 `
  -ClaimCertificateArn '<current-claim-certificate-arn>' `
  -ReplacementClaimCertificateArn '<replacement-claim-certificate-arn>' `
  -ExpectedPolicyName 'stm32h753-fleet-provisioning-claim'
```

The validation is read-only and never downloads or displays private keys. 4. Build a factory firmware release containing the new claim credential. Never
commit the private key or generated credential header. 5. Provision a dedicated canary UID from the allow-list and confirm that it
reconnects with a new unique certificate. 6. Release the new factory image to manufacturing. Existing provisioned devices
require no change. 7. After the factory-image overlap window, set the old claim certificate to
`INACTIVE`, monitor rejected provisioning attempts, then detach its policy. 8. Retain certificate IDs, dates, approver and canary evidence in the release
record.

Audit without changing AWS:

```powershell
./infra/aws/fleet-provisioning/claim-certificate-operations.ps1 `
  -Mode Audit -Region eu-north-1 -ClaimCertificateArn '<claim-certificate-arn>'
```

## Emergency response

If the claim private key may be exposed, stop issuance first. Do not wait for a
new firmware release. The supplied script requires the full ARN, an exact second
entry of the certificate ID and PowerShell confirmation. Use `-WhatIf` first.

```powershell
./infra/aws/fleet-provisioning/claim-certificate-operations.ps1 `
  -Mode EmergencyDisable -Region eu-north-1 `
  -ClaimCertificateArn '<claim-certificate-arn>' `
  -ConfirmCertificateId '<certificate-id>' -WhatIf
```

After disabling it: inspect Fleet Provisioning failures, inventory certificates
created during the exposure window, disable suspicious unique certificates,
rotate the factory image, and document the incident. Never reactivate a
suspected claim certificate.
