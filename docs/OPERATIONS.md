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
