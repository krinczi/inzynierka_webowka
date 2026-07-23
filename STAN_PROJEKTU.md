# Stan projektu: STM32H753 IoT Manager

> **Dokument archiwalny (2026-07-09).** Nie opisuje aktualnego przepływu
> konfiguracji. Obecna implementacja korzysta z Named AWS IoT Device Shadow
> `config`; źródłem prawdy są `README.md`, `docs/CONFIGURATION_PROTOCOL.md`
> oraz testy automatyczne.

Aktualizacja: 2026-07-09

Ten plik opisuje, co w aplikacji jest już przygotowane, co działa lokalnie, co jest jeszcze mockiem oraz co trzeba zrobić, żeby przejść do realnego testu STM32H753 -> AWS IoT MQTT -> aplikacja.

## Co już mamy

Projekt jest aplikacją full-stack do zarządzania urządzeniami IoT STM32H753.

W repozytorium są już:

- frontend Vue 3/Vite,
- backend NestJS,
- worker pod odbiór telemetrii,
- Prisma schema pod PostgreSQL,
- Docker Compose,
- GitHub Actions,
- podstawowa integracja koncepcyjna z AWS IoT,
- ekrany aplikacji dla operatora/admina.

## Frontend

Gotowe widoki:

- logowanie,
- rejestracja,
- dashboard,
- urządzenia,
- szczegóły urządzenia,
- telemetria,
- alarmy/zdarzenia,
- diagnostyka,
- konfiguracja,
- provisioning,
- joby,
- firmware.

Zrobione jest też zabezpieczenie routingu:

- niezalogowany użytkownik trafia na `/login`,
- nieznane ścieżki aplikacji przekierowują niezalogowanego na `/login`,
- po zalogowaniu aplikacja wpuszcza do widoków chronionych.

Obecny dashboard ma kafelki ze skrótami do pełnych sekcji. Ostatnia decyzja produktowa: usunąć panel zarządzania widgetami i przebudować dashboard na bardziej profesjonalny układ:

- mocny pasek KPI u góry,
- bardziej widoczne urządzenia online/offline/krytyczne/job,
- większa sekcja alarmów,
- więcej ciemnego koloru z layoutu,
- telemetria z lepszymi ikonami dla `voltage`, `current`, `signal`, `temperature`.

## Backend

Backend NestJS ma moduły:

- auth,
- users,
- devices,
- dashboard,
- telemetry,
- events,
- diagnostics,
- configuration,
- provisioning,
- jobs,
- firmware,
- aws,
- realtime messaging.

Gotowe funkcje backendowe:

- logowanie i rejestracja,
- JWT access token,
- refresh cookie HttpOnly,
- role systemowe,
- role per urządzenie,
- lista urządzeń,
- szczegóły urządzeń,
- konfiguracja desired/reported,
- historia konfiguracji,
- provisioning token,
- aktywacja urządzenia,
- telemetria demo,
- alarmy demo,
- diagnostyka demo,
- joby demo,
- firmware metadata demo.

Aktualnie aplikacja dziala w trybie hybrydowym. Istniejace widoki korzystaja z `MockDataStore`, ale dane MQTT i komendy moga byc trwale zapisywane do PostgreSQL przez Prisma po ustawieniu `APP_DATA_MODE=prisma` i wykonaniu migracji/generowania Prisma Client. Do pelnej wersji produkcyjnej zostaje rozszerzenie tej warstwy na wszystkie moduly aplikacji.

## Baza danych

Profesjonalna rekomendacja:

- lokalnie: 1 Postgres w Dockerze,
- produkcyjnie: 1 PostgreSQL jako managed database, najlepiej AWS RDS PostgreSQL,
- staging/demo: opcjonalnie osobny PostgreSQL, jeśli będziesz robić wdrożenia pokazowe.

Nie ma sensu stawiać osobnego Postgresa dla frontendu, API i workera. Te części powinny korzystać z tej samej bazy w danym środowisku.

Minimalnie:

```text
local Postgres
production RDS PostgreSQL
```

Profesjonalnie:

```text
local Postgres
staging Postgres
production RDS PostgreSQL Multi-AZ
```

## AWS IoT / MQTT / STM32

Ważne: projekt jest przygotowany koncepcyjnie pod AWS IoT, ale pełny test end-to-end ze STM przez MQTT nie jest jeszcze gotowy.

Obecnie mamy:

- `AwsIotService`,
- klientów AWS SDK dla IoT, IoT Data Plane, S3 i SQS,
- endpoint `/aws/status`,
- konfigurację `AWS_REGION`,
- konfigurację `AWS_IOT_ENDPOINT`,
- konfigurację `AWS_S3_FIRMWARE_BUCKET`,
- konfigurację `AWS_SQS_TELEMETRY_QUEUE_URL`,
- worker, który potrafi odpytywać SQS,
- miejsca w kodzie, gdzie konfiguracja i joby wołają AWS service.

Aktualne ograniczenie:

- `updateDeviceShadow()` jeszcze nie wysyła realnie Device Shadow do AWS,
- `createIotJob()` jeszcze nie tworzy prawdziwego AWS IoT Job,
- worker czyta SQS, ale na razie loguje wiadomości zamiast zapisywać je do bazy,
- nie ma jeszcze pełnego przepływu STM32 -> MQTT -> AWS IoT Rule -> SQS -> worker -> Postgres -> frontend.

Docelowa architektura:

```text
STM32H753
  -> MQTT TLS
  -> AWS IoT Core
  -> IoT Rule
  -> SQS
  -> worker
  -> PostgreSQL/API
  -> frontend
```

Dla komend z aplikacji:

```text
frontend
  -> API
  -> AWS IoT Device Shadow / AWS IoT Jobs / MQTT publish
  -> AWS IoT Core
  -> STM32H753
```

Frontend nie powinien łączyć się bezpośrednio z MQTT. Frontend wysyła akcję do API, a API publikuje komendę do AWS IoT.

## Co trzeba dodać do prawdziwego testu AWS MQTT

Minimum do testu STM <-> AWS <-> aplikacja:

1. Dodać realne `PublishCommand` albo `UpdateThingShadowCommand` w `AwsIotService`.
2. Dodać endpoint testowy, np. `POST /aws/devices/:deviceId/ping`.
3. Ustalić topic komend, np. `stm32/{deviceId}/commands`.
4. Ustalić topic telemetrii, np. `stm32/{deviceId}/telemetry`.
5. Utworzyć w AWS IoT Thing dla STM.
6. Wygenerować certyfikat urządzenia, private key i root CA.
7. Podpiąć IoT Policy do certyfikatu.
8. Skonfigurować STM z endpointem AWS IoT i certyfikatami.
9. Utworzyć IoT Rule przekazującą telemetrię do SQS.
10. Rozbudować worker tak, żeby parsował wiadomości SQS i zapisywał telemetrię/zdarzenia do bazy.

Przykładowe topiki:

```text
stm32/{deviceId}/telemetry
stm32/{deviceId}/events
stm32/{deviceId}/commands
stm32/{deviceId}/jobs/status
$aws/things/{thingName}/shadow/update
$aws/things/{thingName}/shadow/update/accepted
$aws/things/{thingName}/shadow/update/rejected
```

## Uruchomienie lokalne krok po kroku

W PowerShell:

```powershell
cd C:\Users\justy\WebstormProjects\untitled9
cmd /c npm install
cmd /c npm run prisma:generate
cmd /c npm run dev
```

Adresy:

```text
frontend: http://localhost:5173
backend:  http://localhost:3000/api
swagger:  http://localhost:3000/api/docs
```

Konta demo:

```text
admin@example.com / admin123
operator@example.com / operator123
```

Jeśli `prisma:generate` zwróci błąd `EPERM rename query_engine-windows.dll.node`, to najczęściej jakiś proces Node trzyma plik. Zamknij uruchomioną aplikację albo zatrzymaj procesy Node z tego projektu i ponów:

```powershell
cmd /c npm run prisma:generate
```

## Docker

Uruchomienie całego stacka:

```powershell
docker compose up --build
```

W Docker Compose są przygotowane:

- web,
- api,
- worker,
- postgres.

## Najważniejsze komendy developerskie

```powershell
cmd /c npm run dev
cmd /c npm run build
cmd /c npm run lint
cmd /c npm run typecheck
cmd /c npm run test
cmd /c npm run format:write
cmd /c npm run prisma:migrate
```

Na Windows używamy `cmd /c npm ...`, żeby ominąć problem z PowerShell execution policy dla `npm.ps1`.

## Git / GitHub

Standardowy przepływ:

```powershell
git status
git add .
git commit -m "Update IoT management application"
git push
```

Do repozytorium nie wrzucamy:

- `node_modules`,
- `.env`,
- certyfikatów AWS,
- private key,
- wygenerowanych profili debug,
- plików `*.tsbuildinfo`.

## Co jest gotowe do pokazania

Na ten moment można pokazać:

- logowanie i sesję użytkownika,
- dashboard aplikacji,
- listę urządzeń,
- szczegóły urządzenia,
- telemetrię z wykresem,
- alarmy,
- konfigurację desired/reported,
- provisioning,
- joby,
- firmware,
- diagnostykę,
- API Swagger,
- Docker Compose,
- strukturę gotową pod AWS IoT.

## Co jeszcze trzeba dokończyć

Priorytety techniczne:

1. Dokończyć pełną warstwę Prisma/PostgreSQL dla wszystkich modułów aplikacji.
2. Dokończyć prawdziwą integrację AWS IoT:
   - Device Shadow,
   - IoT Jobs,
   - MQTT publish,
   - IoT Rule -> SQS.
3. Rozbudować worker, żeby zapisywał telemetrię do bazy.
4. Dodać testowy endpoint komendy do STM.
5. Poprawić dashboard według ostatniej decyzji wizualnej.
6. Przygotować `.env.example` pod realne AWS IoT.
7. Dodać instrukcję konfiguracji Thing/certyfikatów dla STM32.

## Najbliższy rozsądny krok

Najpierw warto zrobić dashboard i dokumentację porządnie, potem przejść do AWS IoT.

Proponowana kolejność:

1. Poprawić dashboard wizualnie.
2. Dodać realny `PublishCommand` do AWS IoT.
3. Zrobić endpoint `POST /aws/devices/:deviceId/ping`.
4. Przetestować publikację z API do AWS IoT Test Client.
5. Dopiero potem podłączyć STM z certyfikatem.
6. Następnie uruchomić przepływ telemetrii przez SQS i worker.
