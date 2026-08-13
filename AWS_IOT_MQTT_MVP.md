# AWS IoT MQTT MVP

> Uwaga: dokument opisuje historyczny etap MVP. Konfiguracja zostala przeniesiona
> z wlasnych topicow `config/desired` i `config/reported` do Named AWS IoT Device
> Shadow `config`. Aktualny kontrakt znajduje sie w
> `docs/CONFIGURATION_PROTOCOL.md`.

Aktualizacja: 2026-07-09

Ten etap dodaje minimalny most:

```text
STM32H753 -> AWS IoT MQTT -> worker -> backend ingest -> dane aplikacji -> frontend
frontend -> backend -> AWS IoT MQTT -> STM32H753
```

## Co zostalo dodane

- Worker MQTT over TLS na porcie 8883.
- Subskrypcje wildcard:
  - `iot/v1/dev/devices/+/status`
  - `iot/v1/dev/devices/+/telemetry`
  - `iot/v1/dev/devices/+/alerts`
  - `iot/v1/dev/devices/+/diagnostics`
  - `iot/v1/dev/devices/+/config/reported`
  - `iot/v1/dev/devices/+/jobs/result`
- Backend endpoint ingest:
  - `POST /api/iot-ingest/messages`
- Zapis do obecnego `MockDataStore` oraz w trybie `APP_DATA_MODE=prisma` do PostgreSQL:
  - status urzadzenia,
  - `lastSeenAt`,
  - telemetria,
  - alarmy,
  - diagnostyka,
  - reported config,
  - wynik joba, jesli job istnieje.
- Backend publish do AWS IoT przez `PublishCommand`.
- Endpoint komend:
  - `POST /api/devices/:id/commands`
- Przyciski `LED on` i `LED off` w szczegolach urzadzenia.

## Zmienne srodowiskowe

```env
AWS_IOT_REGION=eu-north-1
AWS_IOT_ENDPOINT=apwdkvowp9mdd-ats.iot.eu-north-1.amazonaws.com
AWS_IOT_CLIENT_ID=iot-manager-worker-dev
AWS_IOT_TOPIC_PREFIX=iot/v1/dev/devices
AWS_IOT_CERT_PATH=C:\path\to\worker-certificate.pem.crt
AWS_IOT_KEY_PATH=C:\path\to\worker-private.pem.key
AWS_IOT_CA_PATH=C:\path\to\AmazonRootCA1.pem
IOT_INGEST_URL=http://localhost:3000/api/iot-ingest/messages
IOT_INGEST_SECRET=change-me-ingest-secret
API_INTERNAL_URL=http://localhost:3000/api
```

Certyfikat, private key i root CA nie moga byc commitowane do repozytorium.

## Topic scheme

STM32 publikuje:

```text
iot/v1/dev/devices/stm32h753zi-dev-01/status
iot/v1/dev/devices/stm32h753zi-dev-01/telemetry
iot/v1/dev/devices/stm32h753zi-dev-01/alerts
iot/v1/dev/devices/stm32h753zi-dev-01/diagnostics
iot/v1/dev/devices/stm32h753zi-dev-01/config/reported
iot/v1/dev/devices/stm32h753zi-dev-01/jobs/result
```

Backend publikuje:

```text
iot/v1/dev/devices/stm32h753zi-dev-01/cmd
iot/v1/dev/devices/stm32h753zi-dev-01/config/desired
iot/v1/dev/devices/stm32h753zi-dev-01/jobs
```

## Test statusu

Payload:

```json
{
  "deviceId": "stm32h753zi-dev-01",
  "ts": 1783281860,
  "state": "online",
  "uptimeMs": 7928,
  "firmwareVersion": "0.1.0",
  "ip": "192.168.18.222"
}
```

Efekt:

- backend tworzy urzadzenie, jesli go jeszcze nie ma,
- ustawia `connectionStatus = ONLINE`,
- aktualizuje `lastSeenAt`,
- ustawia firmware,
- frontend pokazuje urzadzenie po odswiezeniu listy.

## Test telemetrii

Payload:

```json
{
  "deviceId": "stm32h753zi-dev-01",
  "ts": 1783281860,
  "voltage": 3.29,
  "current": 0.12,
  "temperature": 31.4,
  "signal": 100
}
```

Efekt:

- backend zapisuje probki `voltage`, `current`, `temperature`, `signal`,
- dashboard i widok telemetrii widza nowe dane po odswiezeniu.

## Test alarmu

Payload:

```json
{
  "deviceId": "stm32h753zi-dev-01",
  "ts": 1783281860,
  "severity": "warning",
  "code": "VOLTAGE_LOW",
  "message": "Supply voltage below configured threshold",
  "value": 3.05
}
```

Efekt:

- backend zapisuje zdarzenie,
- dashboard i widok alarmow pokazuja alarm po odswiezeniu.

## Test komendy

W szczegolach urzadzenia kliknij:

- `LED on`,
- `LED off`.

Backend wysyla:

```json
{
  "commandId": "cmd-...",
  "type": "set_led",
  "value": true,
  "requestedAt": 1783281860
}
```

Na topic:

```text
iot/v1/dev/devices/{deviceId}/cmd
```

## Uruchomienie

```powershell
cd C:\Users\justy\WebstormProjects\untitled9
cmd /c npm install
cmd /c npm run prisma:generate
cmd /c npm run dev
```

Worker bez `AWS_IOT_ENDPOINT` uruchomi sie w mock mode. Z `AWS_IOT_ENDPOINT` wymaga `AWS_IOT_CERT_PATH` i `AWS_IOT_KEY_PATH`.

## Nadal do zrobienia pozniej

- Dalsze rozszerzenie warstwy PostgreSQL na wszystkie moduly aplikacji, nie tylko MQTT/komendy.
- Trwaly zapis historii komend w bazie.
- Automatyczne odswiezanie frontendu przez WebSocket jest podpiete.
- Pelne AWS IoT Jobs zamiast prostego publish na topic `jobs`.
- Pelne Device Shadow przez AWS shadow topics albo `UpdateThingShadowCommand`.
