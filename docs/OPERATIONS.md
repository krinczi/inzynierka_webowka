# Operations runbook

## Health and readiness

- `GET /api/operations/health` is a minimal liveness probe and exposes no credentials.
- `GET /api/operations/ready` verifies PostgreSQL when `APP_DATA_MODE=prisma`.
- `GET /api/operations/metrics` is restricted to `SYSTEM_ADMIN`.
- `POST /api/operations/retention/run` triggers an owner-controlled cleanup immediately.

## Retention

The API deletes diagnostic logs older than `DIAGNOSTIC_LOG_RETENTION_DAYS` and
telemetry older than `TELEMETRY_RETENTION_DAYS`. The default interval is six
hours. Events, commands, certificate lifecycle records and job history are not
deleted automatically because they form the audit trail.

## PostgreSQL backup

Run from a shell that already contains `DATABASE_URL`:

```powershell
powershell -ExecutionPolicy Bypass -File tools/operations/backup-postgres.ps1
```

The script passes the password through the child-process environment, creates a
custom-format `pg_dump`, verifies it with `pg_restore --list`, and prints SHA-256.
The `backups/` directory is ignored by Git. Schedule the script externally and
copy encrypted backups to storage with a tested retention policy. A backup is
not accepted until a restore drill succeeds in an isolated database.

## Device lifecycle

- Factory reset is owner-only. The operator must enter the exact hardware UID
  and explicitly confirm the operation. The STM32 persists the request, sends
  an acknowledgement, clears local state after restart, and automatically
  enters Fleet Provisioning again if its UID remains enabled.
- Normal decommissioning requires an online STM32. The backend waits for the
  device to confirm the durable local wipe request before it disables the
  allow-list identity and active AWS IoT certificate.
- `forceCloudOnly` exists for lost or unreachable equipment. It immediately
  blocks cloud access but cannot prove that credentials were erased locally;
  the API returns this distinction in the operation result and audit event.
- Claim-certificate rotation and emergency disable are handled by
  `infra/aws/fleet-provisioning/claim-certificate-operations.ps1`. The script
  never reads or prints a private key.

## Network recovery

Device Shadow configuration schema 2 supports DHCP and validated static IPv4
settings. Static configuration can opt into DHCP recovery after repeated AWS
connection failures. Schema 1 reports are still accepted and normalized to
DHCP, allowing staged application and firmware upgrades.

## Automatic device-certificate maintenance

The transactional STM32 rotation path can be scheduled by the API. It is
disabled by default so enabling it is an explicit production decision:

```dotenv
CREDENTIAL_ROTATION_ENABLED=true
CREDENTIAL_ROTATION_AGE_DAYS=330
CREDENTIAL_RETIREMENT_ENABLED=true
CREDENTIAL_RETIREMENT_GRACE_MS=3600000
CREDENTIAL_MAINTENANCE_INTERVAL_MS=86400000
```

Only online, active, fully provisioned devices with stable credentials are
eligible. A still-pending command prevents duplicate rotation requests. The
STM32 retains the previous pair until the replacement has passed its stable
MQTT validation window; the backend retires that previous certificate only
after the configured additional grace period. Failures are isolated per device
and retried in a later maintenance pass.
