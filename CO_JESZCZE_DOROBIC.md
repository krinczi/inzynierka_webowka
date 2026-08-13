# Co jeszcze dorobic w projekcie

> Uwaga: to historyczna lista planistyczna. Aktualna implementacja konfiguracji
> korzysta z Named AWS IoT Device Shadow `config`, a nie z wlasnych topicow
> `config/desired` i `config/reported`.

Aktualizacja: 2026-07-09

Ten plik jest praktyczna lista rzeczy, ktore zostaly po obecnym etapie. Projekt ma juz aplikacje full-stack, widoki, mock store, Docker, backend, worker oraz MVP integracji AWS IoT MQTT. Ponizsze punkty mowia, co trzeba jeszcze dopracowac, zeby projekt byl gotowy do realnego testu ze STM32H753 i do bardziej profesjonalnego oddania/pokazania.

## Najwazniejsze teraz

Priorytet na najblizszy etap:

1. Skonfigurowac realne AWS IoT Core.
2. Podlaczyc certyfikaty MQTT dla workera.
3. Potwierdzic, ze STM32 publikuje na ustalone topiki.
4. Przetestowac status STM32 -> AWS MQTT -> worker -> backend -> frontend.
5. Przetestowac komende frontend -> backend -> AWS MQTT -> STM32.
6. Wygenerowac Prisma Client i wypchnac schemat do PostgreSQL.
7. Przetestowac restart aplikacji i potwierdzic, ze dane z MQTT wracaja z PostgreSQL.

## 1. AWS IoT Core

Do zrobienia w AWS:

- utworzyc albo potwierdzic Thing dla STM32, np. `stm32h753zi-dev-01`,
- utworzyc certyfikat urzadzenia STM32,
- podpiac certyfikat do Thing,
- podpiac ograniczona IoT Policy dla STM32,
- utworzyc osobny certyfikat/policy dla workera aplikacji,
- pobrac `AmazonRootCA1.pem`,
- zapisac endpoint AWS IoT, np. `xxxxx-ats.iot.eu-north-1.amazonaws.com`,
- sprawdzic w AWS MQTT Test Client, czy STM publikuje wiadomosci.

Minimalne topiki STM32:

```text
iot/v1/dev/devices/stm32h753zi-dev-01/status
iot/v1/dev/devices/stm32h753zi-dev-01/telemetry
iot/v1/dev/devices/stm32h753zi-dev-01/alerts
```

Minimalne topiki do odbioru przez STM32:

```text
iot/v1/dev/devices/stm32h753zi-dev-01/cmd
iot/v1/dev/devices/stm32h753zi-dev-01/config/desired
iot/v1/dev/devices/stm32h753zi-dev-01/jobs
```

## 2. Plik `.env`

Trzeba uzupelnic lokalny `.env` wartosciami AWS IoT:

```env
AWS_IOT_REGION=eu-north-1
AWS_IOT_ENDPOINT=xxxxx-ats.iot.eu-north-1.amazonaws.com
AWS_IOT_CLIENT_ID=iot-manager-worker-dev
AWS_IOT_TOPIC_PREFIX=iot/v1/dev/devices
AWS_IOT_CERT_PATH=C:\path\to\worker-certificate.pem.crt
AWS_IOT_KEY_PATH=C:\path\to\worker-private.pem.key
AWS_IOT_CA_PATH=C:\path\to\AmazonRootCA1.pem
IOT_INGEST_SECRET=change-me-ingest-secret
```

Nie commitowac:

- `.env`,
- `*.pem`,
- `*.key`,
- `*.crt`,
- certyfikatow STM32,
- prywatnych kluczy.

## 3. Test end-to-end STM32 -> aplikacja

Scenariusz statusu:

1. Uruchomic backend.
2. Uruchomic worker.
3. Uruchomic frontend.
4. Zresetowac STM32.
5. STM32 publikuje status:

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

6. Worker odbiera MQTT.
7. Backend zapisuje status.
8. Frontend pokazuje urzadzenie jako online.

Scenariusz telemetrii:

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

Oczekiwany efekt:

- widok telemetrii pokazuje nowe probki,
- dashboard pokazuje ostatnie wartosci,
- szczegoly urzadzenia pokazuja ostatnia telemetrie.

Scenariusz komendy:

1. Wejsc w szczegoly urzadzenia.
2. Kliknac `LED on`.
3. Backend publikuje na:

```text
iot/v1/dev/devices/stm32h753zi-dev-01/cmd
```

4. STM32 odbiera payload:

```json
{
  "commandId": "cmd-...",
  "type": "set_led",
  "value": true,
  "requestedAt": 1783281860
}
```

5. STM32 wykonuje akcje i publikuje potwierdzenie.

## 4. Przepiecie z MockDataStore na PostgreSQL

Zrobione w trybie hybrydowym: aplikacja nadal uzywa `MockDataStore` jako warstwy roboczej dla istniejacych widokow, ale w trybie `APP_DATA_MODE=prisma` zapisuje realne dane MQTT i komendy do PostgreSQL przez Prisma.

Dodane:

- tabela `Command` w Prisma,
- zapis/aktualizacja statusu urzadzenia w `Device`,
- zapis telemetrii w `Telemetry`,
- zapis alarmow w `Event`,
- zapis diagnostyki w `DiagnosticLog`,
- zapis historii komend w `Command`,
- synchronizacja danych z PostgreSQL do store przy starcie API.

Do wykonania lokalnie po stronie uzytkownika:

- uruchomic generowanie Prisma Client,
- wypchnac schemat do PostgreSQL,
- ustawic `APP_DATA_MODE=prisma`,
- przetestowac restart aplikacji i zachowanie danych.

Priorytetowe tabele:

```text
Device
TelemetrySample
DeviceEvent
DiagnosticLog
Command
```

## 5. Dashboard

Ostatnia decyzja wizualna: usunac zarzadzanie widgetami i zrobic bardziej profesjonalny dashboard.

Do zrobienia:

- usunac panel `Zarzadzaj`,
- usunac przeciaganie/ukrywanie kafelkow,
- zrobic mocny pasek KPI u gory,
- wyroznic offline/critical/job bardziej kolorystycznie,
- powiekszyc sekcje alarmow,
- alarmy powinny zajmowac wieksza wysokosc i szerokosc,
- dodac wiecej ciemnego koloru z sidebaru,
- poprawic telemetrie ikonami:
  - voltage,
  - current,
  - temperature,
  - signal,
- zrobic czytelny layout mobilny.

## 6. Realtime frontend

Zrobione: frontend laczy sie z backendowym Socket.IO namespace `/realtime` i automatycznie odswieza dane po eventach MQTT.

Podpiete zdarzenia:

- `iot.status`,
- `iot.telemetry`,
- `iot.alert`,
- `iot.diagnostic`,
- `iot.config.reported`,
- `iot.job.result`.

Odswiezane ekrany:

- dashboard,
- lista urzadzen,
- szczegoly urzadzenia,
- telemetria,
- alarmy,
- diagnostyka,
- konfiguracja,
- joby.

## 7. Potwierdzenia komend

Teraz aplikacja wysyla komende do STM32, ale nie ma jeszcze pelnego sledzenia odpowiedzi.

Do zrobienia:

- ustalic topic potwierdzen, np.:

```text
iot/v1/dev/devices/{deviceId}/cmd/result
```

- dodac worker subskrybujacy ten topic,
- zapisac status komendy:
  - `SENT`,
  - `DELIVERED`,
  - `ACKED`,
  - `FAILED`,
- pokazac wynik w szczegolach urzadzenia.

## 8. Konfiguracja desired/reported

Obecnie backend publikuje konfiguracje na `config/desired`, a ingest potrafi przyjac `config/reported`.

Do zrobienia:

- dopasowac payload konfiguracji dokladnie do firmware STM32,
- walidowac zakresy po backendzie,
- zapisac historie zmian do bazy,
- pokazac w UI roznice `desired` vs `reported`,
- dodac status synchronizacji konfiguracji.

## 9. AWS IoT Jobs

Na ten moment joby ida jako prosty publish na topic `jobs`.

Profesjonalnie mozna pozniej:

- uzyc prawdziwego AWS IoT Jobs,
- trzymac dokument joba w S3,
- dodac job status z STM32,
- dodac retry/backoff,
- dodac walidacje checksum firmware,
- pokazac timeline joba w UI.

## 10. Bezpieczenstwo

Do sprawdzenia przed oddaniem/pokazem:

- IoT Policy STM32 ograniczona tylko do topikow tego urzadzenia,
- osobna policy dla workera,
- brak certyfikatow w repo,
- `IOT_INGEST_SECRET` ustawiony w `.env`,
- backend waliduje role uzytkownika przy komendach,
- payloady MQTT sa walidowane,
- logi diagnostyczne nie zawieraja sekretow,
- `.env.example` nie zawiera prawdziwych danych.

## 11. Testy

Dodane:

- test ingest statusu,
- test ingest telemetrii z aliasami STM i wartosciami tekstowymi,
- test ingest alertu,
- test ingest diagnostyki,
- test wysylki komendy,
- test parsowania zlego topicu,
- test zlego payloadu telemetrii.

Do rozszerzenia po przepieciu na PostgreSQL:

- test zapisu do tabel Prisma,
- test odczytu danych po restarcie aplikacji,
- test braku dostepu do komendy dla nieuprawnionego uzytkownika,
- test statusu potwierdzen `cmd/result`.

## 12. Deploy

Na pozniej:

- produkcyjny Postgres/RDS,
- API jako kontener,
- worker jako osobny kontener/proces,
- frontend jako statyczny build,
- sekrety przez AWS Secrets Manager albo zmienne srodowiskowe,
- logi aplikacji,
- healthcheck API i workera,
- backup bazy.

## Minimalna definicja "gotowe"

Projekt mozna uznac za gotowy do tego etapu, gdy:

- STM32 publikuje `status`,
- AWS MQTT Test Client widzi wiadomosc,
- worker odbiera wiadomosc,
- backend zapisuje `lastSeenAt`,
- frontend pokazuje urzadzenie online,
- STM32 publikuje telemetrie,
- frontend pokazuje ostatnie wartosci,
- uzytkownik klika `LED on`,
- STM32 odbiera komende z topicu `cmd`,
- aplikacja nie korzysta juz tylko z danych mockowych dla testowanego urzadzenia.

## Kolejnosc prac rekomendowana

1. Skonfigurowac AWS IoT certyfikaty.
2. Uruchomic worker z realnym MQTT.
3. Potwierdzic status STM32 w aplikacji.
4. Potwierdzic telemetrie STM32 w aplikacji.
5. Potwierdzic komende `set_led`.
6. Wygenerowac Prisma Client i wypchnac schemat do PostgreSQL.
7. Poprawic dashboard.
8. Rozszerzyc testy automatyczne po przepieciu na PostgreSQL.
9. Przygotowac finalny opis i screeny do oddania.
