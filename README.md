# STM32H753 IoT Manager

Aplikacja full-stack do zarządzania urządzeniami IoT STM32H753. Repo zawiera backend NestJS, frontend Vue 3/Vite, worker pod telemetrię, schemat Prisma/PostgreSQL, Docker Compose i GitHub Actions.

## Uruchomienie lokalne

1. Skopiuj konfigurację:

```bash
cp .env.example .env
```

2. Zainstaluj zależności:

```bash
npm install
npm run prisma:generate
npm run prisma:migrate:deploy
```

3. Uruchom aplikację:

```bash
npm run dev
```

Frontend działa na `http://localhost:5173`, backend na `http://localhost:3000/api`, Swagger na `http://localhost:3000/api/docs`.

Konto demo:

```text
admin@example.com / admin123
operator@example.com / operator123
```

## Docker

```bash
docker compose up --build
```

W trybie demo API korzysta z danych mock (`APP_DATA_MODE=mock`), a PostgreSQL jest przygotowany pod migrację trwałego stanu przez Prisma. Zmiana na prawdziwy PostgreSQL/RDS powinna wymagać głównie konfiguracji `DATABASE_URL` i implementacji repozytoriów Prisma zamiast mock store.

## Zakres aplikacji

- Użytkownicy, rejestracja, logowanie, JWT access token i HttpOnly refresh cookie.
- Role systemowe oraz role per urządzenie: `OWNER`, `TECHNICIAN`, `OPERATOR`, `VIEWER`.
- Kontrolowane przypisanie nowego urządzenia do konta po tokenie i potwierdzeniu STM32.
- Lista urządzeń, szczegóły, status online/offline, firmware, konfiguracja, AWS Thing, debug.
- Dashboard z aktywnymi urządzeniami, offline, alarmami, telemetrią i jobami.
- Telemetria z filtrowaniem i wykresami ECharts.
- Alarmy i zdarzenia z poziomami `INFO`, `WARNING`, `ALARM`, `CRITICAL`.
- Logi diagnostyczne oraz czasowy tryb debug.
- Natywny Named AWS IoT Device Shadow `config` z przepływem desired/reported.
- Provisioning z jednorazowym tokenem aktywacyjnym i limitem prób.
- Pełne OTA: walidacja podpisanego OTA3, S3, reserved AWS IoT Jobs, trial boot i rollback.
- Worker pod odbiór wiadomości z SQS.
- Docker Compose dla frontend, backend, worker i PostgreSQL.
- CI z lintingiem, type-checkiem, testami, buildem i obrazami Docker.

## Przypisanie nowego urządzenia do użytkownika

1. W środowisku produkcyjnym administrator tworzy w widoku **Użytkownicy** jednorazowe zaproszenie ważne 24 godziny. Użytkownik otwiera link i sam ustawia hasło. Publiczna rejestracja może pozostać wyłączona.
2. STM32 przechodzi Fleet Provisioning. Backend rejestruje urządzenie jako `UNASSIGNED`; administrator systemu widzi je operacyjnie, ale nie staje się jego właścicielem.
3. Administrator generuje jednorazowy token przypisania i przekazuje go przyszłemu właścicielowi razem z numerem seryjnym urządzenia.
4. Zalogowany użytkownik podaje token, numer seryjny i sprzętowy UID.
5. Backend rezerwuje przejęcie dla tego konta i wysyła `provisioning.apply` do STM32.
6. Dopiero odpowiedź `ACKED` z urządzenia tworzy przypisanie `OWNER`. Odrzucenie lub timeout nie nadają własności.

W bazie jest przechowywany wyłącznie hash tokena zaproszenia. Ponowne wygenerowanie zaproszenia dla tego samego adresu unieważnia poprzednie. Właściciel może później nadawać role innym istniejącym kontom przez adres e-mail, zmieniać je i odbierać dostęp. System nie pozwala usunąć ani zdegradować ostatniego właściciela, a każda zmiana dostępu jest zapisywana jako zdarzenie audytowe urządzenia.

## Najważniejsze komendy

```bash
npm run dev
npm run build
npm run lint
npm run typecheck
npm run test
npm run format:write
npm run prisma:migrate
```

Szczegółowy kontrakt konfiguracji urządzenia, zapis Flash i scenariusz testu E2E opisuje dokument [docs/CONFIGURATION_PROTOCOL.md](docs/CONFIGURATION_PROTOCOL.md).

Kontrakt alarmów, diagnostyki, zasady throttlingu i test reconnect opisuje dokument [docs/EVENTS_DIAGNOSTICS_PROTOCOL.md](docs/EVENTS_DIAGNOSTICS_PROTOCOL.md).

Walidację podpisanego firmware, upload S3, tworzenie AWS IoT Jobs i statusy OTA opisuje dokument [docs/OTA_MANAGEMENT.md](docs/OTA_MANAGEMENT.md).

## Zmienne środowiskowe

Wszystkie adresy, sekrety i konfiguracja środowiska są w `.env.example`. Sekrety, certyfikaty i pliki `.env` są ignorowane przez Git.
