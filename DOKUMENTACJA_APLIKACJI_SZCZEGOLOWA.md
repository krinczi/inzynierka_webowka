# STM32H753 IoT Manager - szczegolowa dokumentacja aplikacji

> Stan dokumentu: 2026-07-16  
> Zakres: aplikacja webowa, backend, baza danych, worker MQTT, AWS IoT i interfejsy ze STM32H753.  
> Ten dokument nie zawiera rzeczywistych sekretow, danych dostepowych, certyfikatow ani sciezek do kluczy.

## 1. Cel systemu

STM32H753 IoT Manager jest aplikacja full-stack do obslugi floty urzadzen IoT opartych o STM32H753. Jej rola jest zebranie w jednym miejscu danych telemetrycznych, alarmow, diagnostyki, konfiguracji i operacji serwisowych, a takze bezpieczne wysylanie komend do urzadzenia przez AWS IoT Core.

System zostal zaprojektowany jako most miedzy operatorem a urzadzeniem w chmurze:

```text
operator w przegladarce
  -> frontend Vue
  -> REST API NestJS
  -> AWS IoT MQTT po TLS/mTLS
  -> STM32H753

STM32H753
  -> AWS IoT MQTT po TLS/mTLS
  -> worker MQTT
  -> endpoint ingest API
  -> PostgreSQL i warstwa aplikacji
  -> WebSocket Socket.IO
  -> frontend bez recznego odswiezania
```

Glowny cel MVP zostal osiagniety: aplikacja odbiera wiadomosci MQTT przeslane przez STM32 za posrednictwem AWS IoT Core oraz potrafi opublikowac komende, na przyklad `set_led`, z UI do topicu urzadzenia.

## 2. Aktualny stan realizacji

### 2.1. Funkcje dzialajace

| Obszar                         | Stan                            | Szczegoly                                                                                                                    |
| ------------------------------ | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Frontend                       | Gotowe                          | Vue 3, Vite, Pinia, Vue Router, PrimeIcons, ECharts i responsywny dashboard.                                                 |
| Logowanie                      | Gotowe                          | Rejestracja, logowanie, access token JWT, refresh token w cookie HttpOnly, wylogowanie.                                      |
| Ochrona routingu               | Gotowe                          | Kazdy prywatny adres bez sesji kieruje na `/login`; nieznany adres tez trafia na logowanie lub dashboard.                    |
| Role i dostep do urzadzen      | Gotowe                          | Role systemowe oraz role per urzadzenie sa sprawdzane przez backend.                                                         |
| MQTT STM32 -> aplikacja        | Gotowe                          | Worker laczy sie z AWS IoT po mTLS, odbiera status, telemetrie, alarmy, diagnostyke, reported config i wyniki jobow.         |
| MQTT aplikacja -> AWS -> STM32 | Gotowe                          | API publikuje po mTLS. W UI sa komendy `LED on` i `LED off`; publikacja `set_led` zostala przetestowana.                     |
| Realtime                       | Gotowe                          | Po wiadomosci MQTT API emituje Socket.IO, a widoki automatycznie pobieraja aktualne dane.                                    |
| PostgreSQL                     | Gotowe dla danych MQTT i komend | Schema Prisma zostala zastosowana lokalnie. Urzadzenia, telemetria, zdarzenia, logi i komendy sa zapisywane w trybie Prisma. |
| Testy automatyczne             | Gotowe dla obecnego MVP         | Vitest obejmuje ingest, persistencje, uprawnienia do komend i gateway realtime.                                              |
| CI                             | Gotowe                          | GitHub Actions uruchamia generowanie Prisma, lint, format, typecheck, testy, build i budowanie obrazow Docker.               |

### 2.2. Funkcje istniejace, ale jeszcze niepelne produkcyjnie

| Obszar       | Co juz jest                                                                                                                                           | Czego jeszcze brakuje                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Konfiguracja | Wersjonowany kontrakt desired/reported, walidacja po obu stronach, status PENDING/APPLIED/REJECTED, trwały zapis w PostgreSQL i dual-slot Flash z CRC | Do testu sprzętowego pozostaje kontrolowane przerwanie zasilania podczas zapisu i długotrwały test powtórzeń. |
| Joby         | Formularz, historia, retry, topic `jobs`, odbior `jobs/result`                                                                                        | Prawdziwe AWS IoT Jobs, pobranie pliku przez STM, hash/checksum i zapis do Flash.                             |
| Firmware     | Rejestr metadanych wersji, pliku, checksum i klucza S3                                                                                                | Upload do S3 i rzeczywisty proces OTA.                                                                        |
| Provisioning | Token aktywacyjny, limit prob, termin waznosci i walidacja serial number                                                                              | Produkcyjny bootstrap certyfikatow oraz automatyczna rejestracja Thing/certyfikatu w AWS.                     |
| Komendy      | Publikacja, `cmd/result`, status wykonania i korelacja ACK/FAILED z `commandId`                                                                       | Rozszerzenie katalogu komend i retry dla operacji innych niż test LED.                                        |
| PostgreSQL   | Persistencja danych MQTT i komend oraz hydracja store                                                                                                 | Pelne przepiecie wszystkich modulow z pamieci na repozytoria Prisma.                                          |
| Docker       | Kontenery API, workera, web i Postgresa sa zdefiniowane                                                                                               | Konfiguracja certyfikatow dla kontenera i dopracowanie obrazu runtime Prisma do codziennego uzycia.           |

### 2.3. Kluczowa interpretacja testu LED

Sukces publikacji w UI oraz log API `AWS IoT MQTT message published` potwierdza odcinek:

```text
frontend -> API -> AWS IoT Core
```

Widocznosc tej samej wiadomosci w AWS MQTT Test Client potwierdza, ze AWS przyjal publikacje na poprawnym topicu. Fizyczna reakcja diody na STM32 potwierdza pelny odcinek:

```text
frontend -> API -> AWS IoT Core -> STM32 -> wykonanie akcji
```

Do formalnego potwierdzenia wykonania w samej aplikacji pozostaje dopisanie odpowiedzi STM32 na topic `cmd/result`.

## 3. Stos technologiczny

| Warstwa         | Technologia                                                 | Rola                                                            |
| --------------- | ----------------------------------------------------------- | --------------------------------------------------------------- |
| Frontend        | Vue 3, TypeScript, Vite                                     | Jednostronicowa aplikacja operatora.                            |
| Routing i stan  | Vue Router, Pinia                                           | Chronione trasy i stan sesji.                                   |
| Wizualizacja    | ECharts, vue-echarts                                        | Wykres historii telemetrii.                                     |
| Ikony/UI        | PrimeIcons, CSS aplikacji                                   | Czytelne panele, badge statusow, formularze i dashboard.        |
| Backend         | NestJS 11, TypeScript                                       | REST API, autoryzacja, walidacja, logika biznesowa i WebSocket. |
| Dane            | PostgreSQL 16, Prisma 5                                     | Trwala baza danych w trybie `APP_DATA_MODE=prisma`.             |
| Komunikacja IoT | MQTT.js, AWS IoT Core, port 8883                            | MQTT over TLS/mTLS miedzy aplikacja i AWS IoT.                  |
| Realtime        | Socket.IO                                                   | Powiadomienia browsera o danych MQTT.                           |
| Bezpieczenstwo  | JWT, Argon2, cookie HttpOnly, Helmet, CORS, class-validator | Ochrona sesji, hasel, API i payloadow.                          |
| Kontenery       | Docker, Docker Compose, Nginx                               | Postgres lokalnie oraz opcjonalne obrazy calych uslug.          |
| Jakosc          | ESLint, Prettier, Vitest, GitHub Actions                    | Kontrola stylu, typow, testy i CI.                              |

Wymagany Node.js: `>=20`.

## 4. Struktura repozytorium

```text
apps/
  api/                         NestJS REST API, Prisma i Socket.IO
    src/
      auth/                    sesje JWT i logowanie
      aws/                     publikowanie MQTT i status AWS
      common/                  typy, guardy, store, Prisma, ladowanie env
      configuration/           desired/reported config
      dashboard/               agregacja danych dla dashboardu
      devices/                 urzadzenia, przypisania i komendy
      diagnostics/             logi i tryb debug
      events/                  alarmy i potwierdzanie zdarzen
      firmware/                katalog metadanych firmware
      iot-ingest/              bezpieczny odbior danych z workera
      jobs/                    joby serwisowe
      messaging/               Socket.IO gateway `/realtime`
      provisioning/            tokeny aktywacyjne
      telemetry/               historia i czestotliwosc telemetrii
      users/                   lista uzytkownikow dla administratora
  web/                         Vue 3 SPA
    src/views/                 wszystkie widoki operatora
    src/services/              REST client i Socket.IO
    src/stores/                Pinia auth store
  worker/                      osobny proces MQTT/SQS -> ingest API
prisma/schema.prisma           model PostgreSQL
docker-compose.yml             lokalny Postgres i definicje kontenerow
Dockerfile.api                 obraz API
Dockerfile.worker              obraz workera
Dockerfile.web                 build Vite + Nginx
.github/workflows/ci.yml       pipeline CI
```

## 5. Architektura uruchomieniowa

### 5.1. Uslugi i porty lokalne

| Usluga            | Domyslny adres/port               | Uwagi                                      |
| ----------------- | --------------------------------- | ------------------------------------------ |
| Frontend Vite     | `http://localhost:5173`           | Uzywany przy lokalnym `npm run dev`.       |
| API NestJS        | `http://localhost:3000/api`       | REST API.                                  |
| Swagger           | `http://localhost:3000/api/docs`  | Interaktywna dokumentacja endpointow.      |
| Socket.IO         | `http://localhost:3000/realtime`  | Namespace WebSocket do odswiezania UI.     |
| PostgreSQL Docker | `127.0.0.1:55432`                 | Hostowy port mapowany na `5432` kontenera. |
| Web Docker/Nginx  | `http://localhost:8080`           | Dostepny po uruchomieniu pelnego Compose.  |
| AWS IoT MQTT      | `mqtts://<AWS_IOT_ENDPOINT>:8883` | Polaczenie TLS/mTLS.                       |

### 5.2. Komponenty

1. **Browser / Vue SPA** - pokazuje dane, wykonuje REST requests i nasluchuje Socket.IO.
2. **API NestJS** - autoryzuje uzytkownika, sprawdza role, realizuje logike biznesowa, publikuje MQTT i wystawia endpoint ingest.
3. **Worker** - utrzymuje subskrypcje MQTT do AWS IoT. Nie udostepnia HTTP na zewnatrz; przesyla sprawdzone payloady do API.
4. **PostgreSQL** - przechowuje trwały stan danych objetych obecnym trybem Prisma.
5. **AWS IoT Core** - broker MQTT posredniczacy miedzy aplikacja a STM32.
6. **STM32H753** - publikuje stan i telemetrie, odbiera komendy oraz docelowo raportuje ich wykonanie.

### 5.3. Dwa kierunki danych

#### Telemetria i stan: STM32 do aplikacji

```text
STM32 publish
  -> AWS IoT Core
  -> worker subskrybuje MQTT QoS 1
  -> worker waliduje JSON obiektu
  -> POST /api/iot-ingest/messages z sekretem ingestu
  -> IotIngestService waliduje topic i payload
  -> aktualizacja store i PostgreSQL w trybie Prisma
  -> Socket.IO emituje kanal iot.*
  -> widok Vue odswieza dane z REST API
```

#### Komenda: aplikacja do STM32

```text
klikniecie operatora
  -> POST /api/devices/:id/commands
  -> kontrola JWT i roli per urzadzenie
  -> DevicesService tworzy commandId i payload
  -> AwsIotService laczy sie po MQTT TLS/mTLS
  -> publish QoS 1 do iot/v1/dev/devices/{deviceId}/cmd
  -> AWS IoT Core
  -> STM32 subskrybuje topic i wykonuje komende
```

## 6. Frontend

### 6.1. Shell aplikacji

Po zalogowaniu frontend renderuje staly shell z:

- lewym sidebarem `STM IoT Manager`,
- naglowkiem z nazwa aktualnej sekcji,
- identyfikacja zalogowanego uzytkownika,
- przyciskiem wylogowania,
- glowna przestrzenia na aktywny widok.

Nawigacja zawiera: Dashboard, Urzadzenia, Telemetria, Alarmy, Diagnostyka, Konfiguracja, Provisioning, Joby i Firmware.

### 6.2. Routing i ochrona adresow

| Trasa            | Widok                | Dostep                                                     |
| ---------------- | -------------------- | ---------------------------------------------------------- |
| `/login`         | Logowanie            | Publiczny.                                                 |
| `/register`      | Rejestracja          | Publiczny.                                                 |
| `/`              | Dashboard            | Wymaga sesji.                                              |
| `/devices`       | Urzadzenia           | Wymaga sesji.                                              |
| `/devices/:id`   | Szczegoly urzadzenia | Wymaga sesji i dostepu sprawdzonego przez API.             |
| `/telemetry`     | Telemetria           | Wymaga sesji.                                              |
| `/events`        | Alarmy i zdarzenia   | Wymaga sesji.                                              |
| `/diagnostics`   | Diagnostyka          | Wymaga sesji.                                              |
| `/configuration` | Konfiguracja         | Wymaga sesji.                                              |
| `/provisioning`  | Provisioning         | Wymaga sesji dla listy/tokenow.                            |
| `/jobs`          | Joby serwisowe       | Wymaga sesji.                                              |
| `/firmware`      | Firmware             | Wymaga sesji.                                              |
| dowolna nieznana | fallback             | Niezalogowany trafia na `/login`; zalogowany na dashboard. |

Router najpierw sprawdza stan Pinia. Gdy access token jest zapisany, ale obiekt uzytkownika nie zostal jeszcze zaladowany, frontend wywoluje `/auth/me`; w razie 401 probuje odswiezyc sesje przez `/auth/refresh`.

### 6.3. Sesja browsera

- Access token JWT jest trzymany w pamieci aplikacji i w `localStorage` pod kluczem `iot_access_token`.
- Kazdy request API dodaje naglowek `Authorization: Bearer <token>`.
- Refresh token jest ustawiany przez backend jako cookie HttpOnly z ograniczeniem sciezki `/api/auth`.
- Po odpowiedzi 401 klient wykonuje jedno automatyczne `POST /auth/refresh`, zapisuje nowy access token i ponawia pierwotne zadanie.
- Wylogowanie wywoluje `/auth/logout`, czysci cookie po stronie serwera i czysci stan browsera.

### 6.4. Widoki funkcjonalne

#### Dashboard

Dashboard nie posiada juz przesuwania ani ukrywania widgetow. Jest stala, operacyjna strona pierwsza z:

- paskiem KPI: liczba urzadzen, aktywne, offline, krytyczne zdarzenia i aktywne joby,
- kolorami informujacymi o ryzyku: zielony, bursztynowy, czerwony, niebieski i turkusowy,
- blokiem kondycji floty z procentem online/offline,
- ostatnia telemetria z ikonami dla temperatury, wilgotnosci, napiecia, pradu i sygnalu,
- duzym blokiem priorytetowych zdarzen,
- lista aktywnych jobow z paskiem postepu,
- linkami z kazdego KPI do pelnej sekcji.

Dashboard odswieza sie po kanalach: `iot.status`, `iot.telemetry`, `iot.alert`, `iot.diagnostic`, `iot.job.result`.

#### Urzadzenia

Widok pozwala:

- dodac rekord urzadzenia (`deviceId`, serial number, nazwa i opcjonalny AWS Thing name),
- przegladac karty urzadzen,
- zobaczyc lifecycle status, stan polaczenia, provisioning, firmware i ostatni kontakt,
- przejsc do szczegolow urzadzenia.

#### Szczegoly urzadzenia

Widok pokazuje firmware, wersje konfiguracji, stan AWS IoT, debug i liczbe alarmow. Dodatkowo prezentuje najnowsza telemetrie, ostatnie zdarzenia i przypisania uzytkownikow.

Najwazniejsza czesc testowa to panel **Komenda testowa STM32**:

- `LED on` wysyla `type: set_led` i `value: true`,
- `LED off` wysyla `type: set_led` i `value: false`.

Wynik po stronie UI pokazuje wygenerowane `commandId` i topic albo blad publikacji.

#### Telemetria

Widok ma filtry urzadzenia, typu metryki i limitu odczytow. Dostepne typy to: `temperature`, `humidity`, `voltage`, `current`, `signal`. Tabela pokazuje historie, a ECharts buduje serie liniowe pogrupowane wedlug urzadzenia i metryki.

#### Alarmy i zdarzenia

Widok filtruje wedlug urzadzenia, severity, statusu i fragmentu kodu. Obsluguje poziomy `INFO`, `WARNING`, `ALARM`, `CRITICAL` i statusy `NEW`, `ACKNOWLEDGED`, `RESOLVED`. Operator z poprawna rola moze potwierdzic zdarzenie `NEW`.

#### Diagnostyka

Widok zawiera:

- filtry logow wedlug urzadzenia, poziomu i limitu,
- tabele logow z czasem i zrodlem,
- ustawienie trybu debug dla wybranego urzadzenia,
- wlaczenie/wylaczenie debug, TTL od 1 do 240 minut i poziom logowania.

#### Konfiguracja

Widok pobiera konfiguracje urzadzenia i udostepnia zmiane:

- czestotliwosci telemetrii: 5-3600 sekund,
- listy aktywnych metryk,
- poziomu logowania,
- maksymalnego rozmiaru logu: 64-4096 B,
- MQTT keep-alive: 15-900 sekund,
- zgody na rollback firmware.

Po zapisie aplikacja publikuje pełną, wersjonowaną konfigurację desired z QoS 1 i flagą retain. Widok pokazuje status `PENDING`, `APPLIED` albo `REJECTED`, wersję żądaną i zastosowaną, komunikat STM oraz pełny reported config. Odpowiedź urządzenia odświeża widok automatycznie przez `iot.config.reported`.

#### Provisioning

Widok sluzy do utworzenia tokenu aktywacyjnego dla urzadzenia oraz do aktywacji tokenem i numerem seryjnym. Pokazuje liste wydanych tokenow. Token ma czas waznosci od 5 do 1440 minut i maksymalnie piec prob uzycia.

#### Joby

Mozna utworzyc job typu `FIRMWARE_UPDATE`, `SERVICE_OPERATION`, `CONFIG_SYNC` lub `REBOOT`. Formularz przyjmuje urzadzenie oraz opcjonalnie S3 key, wersje firmware i checksum. Tabela pokazuje status, postep, integralnosc i liczbe retry; dostepny jest przycisk ponowienia.

#### Firmware

Widok prowadzi katalog metadanych plikow firmware: wersja, nazwa pliku, rozmiar, checksum i referencja S3. Nie wykonuje jeszcze uploadu pliku ani OTA.

### 6.5. Realtime w frontendzie

`useRealtimeRefresh` tworzy jedno polaczenie `socket.io-client` do namespace `/realtime`. Dla danego widoku nasluchuje wskazanych kanalow, a nastepnie wykonuje odswiezenie REST z opoznieniem 500 ms. Opoznienie scala serie szybkich zdarzen MQTT i ogranicza liczbe odswiezen.

Kanaly zdefiniowane po stronie frontendu:

```text
iot.status
iot.telemetry
iot.alert
iot.diagnostic
iot.config.reported
iot.job.result
```

## 7. Backend NestJS

### 7.1. Start API i middleware

API:

- ustawia globalny prefix `/api`,
- aktywuje CORS tylko dla originow z konfiguracji frontendu i z `credentials: true`,
- uzywa Helmet dla naglowkow bezpieczenstwa,
- uzywa compression,
- parsuje cookie przez `cookie-parser`,
- ma globalny `ValidationPipe` z `whitelist`, `transform` i `forbidNonWhitelisted`,
- wystawia Swagger pod `/api/docs`.

Walidacja `forbidNonWhitelisted` oznacza, ze dodatkowe nieznane pola w DTO powinny zostac odrzucone zamiast ignorowane.

### 7.2. Moduly

| Modul                 | Odpowiedzialnosc                                            |
| --------------------- | ----------------------------------------------------------- |
| `AuthModule`          | Rejestracja, logowanie, refresh i logout.                   |
| `UsersModule`         | Lista uzytkownikow dostepna dla administratora systemowego. |
| `DevicesModule`       | Rejestr urzadzen, szczegoly, przypisania i komendy.         |
| `DashboardModule`     | Agregacja KPI, telemetrii, zdarzen i jobow.                 |
| `TelemetryModule`     | Historia, najnowsze probki i ustawienie czestotliwosci.     |
| `EventsModule`        | Lista i potwierdzanie alarmow/zdarzen.                      |
| `DiagnosticsModule`   | Logi oraz tymczasowy tryb debug.                            |
| `ConfigurationModule` | Desired/reported config i historia zmian.                   |
| `ProvisioningModule`  | Tokeny aktywacyjne i aktywacja urzadzenia.                  |
| `JobsModule`          | Tworzenie, odczyt i ponawianie jobow.                       |
| `FirmwareModule`      | Katalog metadanych firmware.                                |
| `AwsModule`           | Status AWS i publish MQTT.                                  |
| `IotIngestModule`     | Chroniony endpoint dla workera.                             |
| `MessagingModule`     | Gateway Socket.IO.                                          |
| `CommonModule`        | Typy, guardy, store i Prisma.                               |

### 7.3. Autoryzacja i role

#### Role systemowe

```text
SYSTEM_ADMIN
USER
```

`SYSTEM_ADMIN` jest wymagany przez endpoint listy wszystkich uzytkownikow.

#### Role per urzadzenie

```text
OWNER
TECHNICIAN
OPERATOR
VIEWER
```

Zasada dostepu:

- lista i podglad danych wymagaja przypisania do urzadzenia lub roli administratora,
- `OWNER`, `TECHNICIAN` i `OPERATOR` moga wysylac komendy, zmieniac konfiguracje i wykonywac retry jobow,
- `OWNER` i `TECHNICIAN` moga ustawic tryb debug,
- `VIEWER` ma charakter odczytowy.

### 7.4. Sesje i hasla

- Haslo jest hashowane Argon2, nigdy nie powinno byc zwracane przez API.
- Access JWT ma TTL 15 minut.
- Refresh JWT ma TTL 7 dni.
- W store przechowywany jest hash refresh tokenu, co pozwala uniewaznic sesje przez logout.
- Refresh cookie jest `HttpOnly`; przy produkcyjnym HTTPS ma `Secure` i `SameSite=None`, lokalnie `SameSite=Lax`.

W produkcji sekret JWT musi byc dlugim losowym sekretem przekazanym tylko przez bezpieczny mechanizm konfiguracji. Fallback developerski w kodzie nie jest wartoscia do wdrozenia produkcyjnego.

### 7.5. Mapa REST API

Wszystkie adresy sa poprzedzone `/api`.

| Metoda | Endpoint                                   | Ochrona                         | Dzialanie                                                   |
| ------ | ------------------------------------------ | ------------------------------- | ----------------------------------------------------------- |
| POST   | `/auth/register`                           | publiczny                       | Tworzy konto i sesje.                                       |
| POST   | `/auth/login`                              | publiczny                       | Loguje, zwraca access token i ustawia refresh cookie.       |
| POST   | `/auth/refresh`                            | refresh cookie                  | Rotuje sesje i zwraca access token.                         |
| POST   | `/auth/logout`                             | JWT                             | Uniewaznia refresh token.                                   |
| GET    | `/auth/me`                                 | JWT                             | Zwraca profil sesji.                                        |
| GET    | `/users`                                   | JWT + SYSTEM_ADMIN              | Lista uzytkownikow.                                         |
| GET    | `/dashboard`                               | JWT                             | Podsumowanie KPI dla dostepnej floty.                       |
| GET    | `/devices`                                 | JWT                             | Lista dostepnych urzadzen.                                  |
| POST   | `/devices`                                 | JWT                             | Tworzy urzadzenie.                                          |
| GET    | `/devices/:id`                             | JWT + dostep                    | Szczegoly urzadzenia.                                       |
| PATCH  | `/devices/:id`                             | JWT + uprawnienia               | Zmienia podstawowe pola urzadzenia.                         |
| GET    | `/devices/:id/telemetry`                   | JWT + dostep                    | Historia telemetrii urzadzenia.                             |
| GET    | `/devices/:id/events`                      | JWT + dostep                    | Zdarzenia urzadzenia.                                       |
| POST   | `/devices/:id/assignments`                 | JWT + OWNER                     | Przypisuje uzytkownika i role.                              |
| POST   | `/devices/:id/commands`                    | JWT + OWNER/TECHNICIAN/OPERATOR | Publikuje komende MQTT.                                     |
| GET    | `/telemetry`                               | JWT                             | Filtrowana historia telemetrii.                             |
| GET    | `/telemetry/latest`                        | JWT                             | Najnowsza wartosc kazdej metryki.                           |
| PATCH  | `/telemetry/devices/:deviceId/frequency`   | JWT + uprawnienia               | Zmienia desired frequency w warstwie aplikacji.             |
| GET    | `/events`                                  | JWT                             | Filtrowane alarmy i zdarzenia.                              |
| PATCH  | `/events/:id/acknowledge`                  | JWT + uprawnienia               | Potwierdza zdarzenie.                                       |
| GET    | `/diagnostics/logs`                        | JWT                             | Filtrowane logi.                                            |
| GET    | `/diagnostics/devices/:deviceId/debug`     | JWT + dostep                    | Stan debug.                                                 |
| PATCH  | `/diagnostics/devices/:deviceId/debug`     | JWT + OWNER/TECHNICIAN          | Ustawia debug i TTL.                                        |
| GET    | `/configuration/devices/:deviceId`         | JWT + dostep                    | Desired, reported, wersja i status sync.                    |
| GET    | `/configuration/devices/:deviceId/history` | JWT + dostep                    | Historia zmian w store.                                     |
| PUT    | `/configuration/devices/:deviceId`         | JWT + uprawnienia               | Waliduje i publikuje desired config.                        |
| GET    | `/provisioning`                            | JWT                             | Tokeny dla dostepnych urzadzen.                             |
| POST   | `/provisioning/tokens`                     | JWT + OWNER/TECHNICIAN          | Generuje token aktywacyjny.                                 |
| POST   | `/provisioning/activate`                   | publiczny                       | Jednorazowa aktywacja tokenem i serial number.              |
| GET    | `/jobs`                                    | JWT                             | Lista jobow.                                                |
| POST   | `/jobs`                                    | JWT + uprawnienia               | Tworzy job i publikuje na MQTT.                             |
| GET    | `/jobs/:id`                                | JWT + dostep                    | Szczegoly i historia joba.                                  |
| POST   | `/jobs/:id/retry`                          | JWT + uprawnienia               | Oznacza job jako retrying.                                  |
| GET    | `/firmware`                                | JWT                             | Lista metadanych firmware.                                  |
| POST   | `/firmware`                                | JWT                             | Dodaje metadane firmware.                                   |
| GET    | `/aws/status`                              | JWT                             | Bezpieczny status konfiguracji AWS bez ujawniania sekretow. |
| POST   | `/iot-ingest/messages`                     | sekret `x-iot-ingest-secret`    | Wewnetrzny ingest z workera.                                |

### 7.6. Walidacja istotnych danych

| Dane                | Reguly                                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------------------------- |
| Rejestracja         | name min. 2, poprawny e-mail, password min. 8.                                                           |
| Urzadzenie          | `deviceId` i serial min. 3, name min. 2.                                                                 |
| Komenda             | niepusty string `type`, opcjonalne `value` i `commandId`.                                                |
| Telemetry frequency | int 5-3600 sekund.                                                                                       |
| Konfiguracja        | metryki jako tablica stringow, min. jedna metryka, log 64-4096 B, keep-alive 15-900 s, boolean rollback. |
| Debug               | boolean, TTL 1-240 min, poprawny LogLevel.                                                               |
| Provisioning        | token min. 8, serial min. 3, waznosc tokenu 5-1440 min.                                                  |
| Listy danych        | telemetry/events limit 1-500, diagnostics limit 1-1000.                                                  |

## 8. MQTT i AWS IoT Core

### 8.1. Transport i uwierzytelnianie

API i worker lacza sie z AWS IoT przez `mqtts` na porcie `8883`. Uzywaja:

- client certificate,
- private key,
- opcjonalnego Amazon Root CA,
- unikalnego `clientId`, osobnego dla API i workera,
- automatycznego reconnectu,
- keep-alive 60 s,
- QoS 1 przy subskrypcjach i publikacji.

Pliki certyfikatu i klucza sa odczytywane dopiero lokalnie podczas startu procesu; nie sa przechowywane w repozytorium i nie powinny byc kopiowane do dokumentacji, logow ani commitow.

### 8.2. Namespace topicow

Domyslny prefix aplikacji:

```text
iot/v1/dev/devices
```

Nazwa konkretnego urzadzenia wynika z `deviceId`, na przyklad `stm32-001`.

#### Wiadomosci publikowane przez STM32

```text
iot/v1/dev/devices/{deviceId}/status
iot/v1/dev/devices/{deviceId}/telemetry
iot/v1/dev/devices/{deviceId}/alerts
iot/v1/dev/devices/{deviceId}/diagnostics
```

Worker subskrybuje wildcardy `iot/v1/dev/devices/+/...` dla powyzszych kanalow oraz
`$aws/things/+/shadow/name/config/update/documents` dla konfiguracji raportowanej.

#### Wiadomosci publikowane przez aplikacje

```text
iot/v1/dev/devices/{deviceId}/cmd
$aws/things/{deviceId}/shadow/name/config/update
$aws/things/{deviceId}/jobs/...
```

Konfiguracja korzysta z natywnego Named AWS IoT Device Shadow `config`. API
aktualizuje `state.desired`, STM publikuje `state.reported`, a worker normalizuje
Shadow `update/documents` do wewnetrznego kontraktu ingest.

### 8.3. Kontrakt wiadomosci STM32 -> aplikacja

Kazdy topic jest walidowany. Topic musi zaczynac sie poprawnym prefiksem, zawierac deviceId i obslugiwany kanal. Jezeli JSON zawiera `deviceId`, musi on byc identyczny z deviceId uzyskanym z topicu. Rozbieznosc jest bledem 400.

`ts` jest opcjonalny. Jezeli jest liczba w sekundach Unix lub milisekundach Unix, API zamienia go na ISO 8601. W przeciwnym razie uzywa czasu otrzymania wiadomosci.

#### Status

Topic:

```text
iot/v1/dev/devices/{deviceId}/status
```

Przyklad:

```json
{
  "deviceId": "stm32-001",
  "ts": 1780000000,
  "state": "online",
  "firmwareVersion": "0.1.0",
  "uptimeMs": 7928
}
```

Efekt: tworzy urzadzenie, jezeli jeszcze nie istnieje; aktualizuje `lastSeenAt`, connection status, lifecycle status, `awsIotConnected` i opcjonalnie firmware. `state: offline` ustawia OFFLINE, a `state: error` lifecycle ERROR.

#### Telemetria

Topic:

```text
iot/v1/dev/devices/{deviceId}/telemetry
```

Przyklad:

```json
{
  "deviceId": "stm32-001",
  "ts": 1780000000,
  "voltage": 3.29,
  "current": 0.12,
  "temperature": 31.4,
  "humidity": 48.2,
  "signal": 100
}
```

Akceptowane aliasy:

| Metryka zapisywana | Akceptowane pola                    |
| ------------------ | ----------------------------------- |
| `voltage`          | `voltage`, `vbat`, `batteryVoltage` |
| `current`          | `current`, `ampere`                 |
| `temperature`      | `temperature`, `temp`               |
| `humidity`         | `humidity`, `hum`                   |
| `signal`           | `signal`, `rssi`                    |

Metryki moga byc na poziomie glownego JSON albo w obiekcie `telemetry` lub `metrics`. Wartosc tekstowa z jednostka, np. `"24.5 degC"`, jest parsowana jako liczba. Brak jakiejkolwiek liczbowej metryki powoduje blad 400.

Efekt: powstaje od 1 do 5 rekordow Telemetry, urzadzenie staje sie online, dane sa przyciete w store do 5000 najnowszych rekordow i emitowany jest `iot.telemetry`.

#### Alarm/zdarzenie

Topic:

```text
iot/v1/dev/devices/{deviceId}/alerts
```

Przyklad:

```json
{
  "deviceId": "stm32-001",
  "severity": "warning",
  "code": "VOLTAGE_LOW",
  "message": "Supply voltage below threshold",
  "value": 3.05
}
```

Mapowanie severity: `critical`/`error` -> CRITICAL, `alarm` -> ALARM, `warning`/`warn` -> WARNING, pozostale -> INFO. W przypadku pola `value` jest ono dolaczane do tresci komunikatu. Store trzyma maksymalnie 2000 najnowszych eventow.

#### Diagnostyka

Topic:

```text
iot/v1/dev/devices/{deviceId}/diagnostics
```

Przyklad:

```json
{
  "deviceId": "stm32-001",
  "level": "debug",
  "source": "network",
  "message": "MQTT reconnect completed"
}
```

Poziomy `error`, `warn`/`warning`, `info`, `debug`, `trace` sa mapowane na LogLevel. Jesli jest `source`, backend dodaje prefiks `[source]` do wiadomosci. Store trzyma maksymalnie 500 logow.

#### Reported configuration

Worker odbiera dokument Named Shadow:

```text
$aws/things/{deviceId}/shadow/name/config/update/documents
```

Parser wymaga kompletnej koperty kontraktu v1: `schemaVersion`, `requestVersion`, `configVersion`, `status`, `message` i pełnego obiektu `configuration`. Backend ponownie sprawdza zakresy, listę metryk i typy, zapisuje stan reported oraz metadane synchronizacji, tworzy zdarzenie `CONFIG_APPLIED`/`CONFIG_REJECTED` i emituje `iot.config.reported`. Dokładny kontrakt opisuje `docs/CONFIGURATION_PROTOCOL.md`.

#### Wynik joba

Topic:

```text
iot/v1/dev/devices/{deviceId}/jobs/result
```

Payload moze zawierac `jobId`, `status`, `progressPercent`, `integrityStatus` i `message`. Gdy job o identyfikatorze istnieje w store, aktualizowany jest jego status, postep, integralnosc i historia; frontend dostaje `iot.job.result`.

### 8.4. Kontrakt komendy aplikacja -> STM32

Endpoint komendy buduje payload:

```json
{
  "commandId": "cmd-wygenerowany-uuid",
  "type": "set_led",
  "value": true,
  "requestedAt": 1780000000
}
```

`requestedAt` jest czasem Unix w sekundach. Domyslne `value`, gdy nie zostanie przekazane, to `true`.

Przyklad LED ON:

```text
topic: iot/v1/dev/devices/stm32-001/cmd
payload: {"commandId":"cmd-test-1","type":"set_led","value":true,"requestedAt":1780000000}
```

Przyklad LED OFF zmienia tylko `value` na `false`.

API zapisuje historie komendy z `commandId`, typem, wartoscia, topicem, flaga `sentToAws`, uzytkownikiem zadajacym i czasem zgloszenia. Aktualnie nie ma jeszcze osobnego statusu `ACKED`/`FAILED` zwroconego przez STM32.

### 8.5. Zalecany kontrakt `cmd/result` do nastepnego etapu

Nalezy dodac subskrypcje:

```text
iot/v1/dev/devices/+/cmd/result
```

oraz payload w rodzaju:

```json
{
  "deviceId": "stm32-001",
  "commandId": "cmd-wygenerowany-uuid",
  "status": "ACKED",
  "message": "LED switched on",
  "executedAt": 1780000005
}
```

API powinno odnalezc Command po `commandId`, zaktualizowac status wykonania i wyemitowac WebSocket. Do tego potrzebne jest rozszerzenie modelu `Command` o status, czas odpowiedzi i opis bledu.

## 9. Worker MQTT i SQS

### 9.1. Worker MQTT

Worker uruchamiany przez `npm run dev:worker`:

1. Odczytuje lokalna konfiguracje tylko w swoim procesie.
2. Gdy ma endpoint MQTT, zestawia `mqtts://endpoint:8883` z mTLS.
3. Po `connect` subskrybuje szesc wildcard topicow z QoS 1.
4. Przy kazdej wiadomosci zapisuje bezpieczny log z samym topikiem.
5. Wymaga, aby payload byl obiektem JSON, a nie tablica lub tekstem.
6. Przekazuje go HTTP POST do `/api/iot-ingest/messages` z `x-iot-ingest-secret`.
7. Loguje osobno odbior i powodzenie/przyczyne bledu forwardowania.
8. Obsluguje reconnect, error, close oraz SIGINT/SIGTERM.

### 9.2. Alternatywny worker SQS

Jesli nie ma endpointu MQTT, ale jest adres kolejki SQS, worker przechodzi w tryb pollingu SQS:

- co domyslnie 5000 ms wykonuje ReceiveMessage,
- odbiera maksymalnie 10 wiadomosci,
- oczekuje envelope `{ topic, payload }`,
- po udanym ingest usuwa wiadomosc z kolejki,
- przy bledzie loguje blad i nie udaje sukcesu.

W obecnym lokalnym MVP uzywany jest bezposredni MQTT worker. SQS jest przygotowana opcja architektoniczna dla IoT Rule i wdrozenia bardziej asynchronicznego.

## 10. Realtime Socket.IO

Backendowy `RealtimeGateway` dziala pod namespace `/realtime` i emituje dowolny kanal tylko po aktualizacji danych przez ingest. Nie przesyla calych rekordow telemetrii; przekazuje lekkie zdarzenie identyfikujace urzadzenie i czas. Frontend potem pobiera swieze dane z autoryzowanego REST API.

To podejscie daje:

- mniejsze i prostsze payloady WebSocket,
- jedno zrodlo danych widokow - REST API,
- zgodnosc z filtrami i uprawnieniami,
- brak koniecznosci implementowania osobnych modeli danych w Socket.IO.

## 11. PostgreSQL i Prisma

### 11.1. Tryby danych

`PrismaService` laczy sie z baza tylko gdy `APP_DATA_MODE` ma jedna z wartosci:

```text
prisma
postgres
postgresql
database
```

W praktyce dla lokalnej pracy nalezy ustawic `APP_DATA_MODE=prisma` w prywatnym `.env` i uruchomic kontener `postgres`.

System ma obecnie architekture hybrydowa:

- `MockDataStore` jest nadal wspolna warstwa robocza wielu starszych modulow i dostarcza dane demonstracyjne,
- po starcie API, w trybie Prisma, store hydratuje dane z PostgreSQL,
- MQTT ingest i komendy trwale zapisuje do PostgreSQL,
- nie wszystkie formularze biznesowe zapisują jeszcze wszystkie swoje zmiany przez Prisma.

To oznacza, ze dla obecnego celu telemetrycznego baza jest realnie uzywana, ale pelna produkcyjna warstwa repozytoriow jest dalszym etapem.

### 11.2. Model danych

| Model                  | Przeznaczenie                                                                                               | Kluczowe relacje/indeksy                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `User`                 | Konto, email, hash hasla, rola systemowa, hash refresh tokenu                                               | assignments, config history, provisioning tokens, jobs.  |
| `Device`               | Tożsamość, stan, połączenie, firmware, debug, provisioning, desired/reported config i status synchronizacji | telemetry, events, logs, commands, config history, jobs. |
| `DeviceAssignment`     | Rola uzytkownika dla konkretnego urzadzenia                                                                 | Klucz zlozony `(userId, deviceId)`.                      |
| `Telemetry`            | Jedna probka jednej metryki                                                                                 | Index `(deviceId, metric, recordedAt)`.                  |
| `Event`                | Alarm/zdarzenie i potwierdzenie                                                                             | Index `(deviceId, severity, status, createdAt)`.         |
| `DiagnosticLog`        | Log diagnostyczny                                                                                           | Index `(deviceId, level, createdAt)`.                    |
| `Command`              | Historia publikacji z aplikacji                                                                             | `commandId` unique, index `(deviceId, requestedAt)`.     |
| `ConfigurationHistory` | Historia desired config                                                                                     | Index `(deviceId, version)`.                             |
| `ProvisioningToken`    | Hash tokenu, TTL, limit prob                                                                                | Index `(deviceId, expiresAt)`.                           |
| `Job`                  | Job serwisowy lub firmware                                                                                  | Index `(deviceId, status, createdAt)`.                   |
| `JobHistory`           | Kolejne statusy joba                                                                                        | Relacja do Job.                                          |
| `Firmware`             | Metadane wersji firmware                                                                                    | `version` unique.                                        |

### 11.3. Enumy domenowe

```text
SystemRole: SYSTEM_ADMIN, USER
DeviceAccessRole: OWNER, TECHNICIAN, OPERATOR, VIEWER
DeviceLifecycleStatus: ACTIVE, INACTIVE, ERROR
ConnectionStatus: ONLINE, OFFLINE
ProvisioningStatus: NOT_STARTED, TOKEN_ISSUED, IN_PROGRESS, PROVISIONED, FAILED
EventSeverity: INFO, WARNING, ALARM, CRITICAL
EventStatus: NEW, ACKNOWLEDGED, RESOLVED
LogLevel: ERROR, WARN, INFO, DEBUG, TRACE
JobStatus: QUEUED, IN_PROGRESS, SUCCEEDED, FAILED, RETRYING
FirmwareIntegrityStatus: PENDING, VALID, INVALID
ConfigurationSyncStatus: PENDING, APPLIED, REJECTED
```

### 11.4. Co jest odtwarzane przy starcie z bazy

W trybie Prisma store laduje najnowsze dane do pamieci:

- urzadzenia,
- telemetrie - do 5000 rekordow,
- eventy - do 2000 rekordow,
- diagnostyke - do 500 rekordow,
- joby - do 1000 rekordow,
- historie jobow - do 2000 rekordow,
- firmware - do 500 rekordow.

Hydracja dodaje administratorowi demonstracyjnemu przypisanie OWNER dla urządzeń, dla których go jeszcze nie ma. Desired config, reported config, wersje, komunikat i czas ostatniej odpowiedzi są odtwarzane z pól modelu `Device`. Osobna `ConfigurationHistory` nadal opisuje historię zmian desired.

### 11.5. Lokalna baza

Docker Compose definiuje jeden kontener PostgreSQL 16 Alpine z wolumenem `postgres-data`. Kontener sluzy jednoczesnie API i workerowi; nie tworzy sie osobnych PostgreSQL dla frontendu, API i workera.

Port hosta to `55432`, aby uniknac kolizji z lokalnymi instalacjami PostgreSQL na `5432`.

### 11.6. Zwykly proces uruchomienia z realna baza

Uzytkowniczka samodzielnie utrzymuje prywatny `.env`; dokumentacja nie odczytuje go ani nie podaje jego sekretow. Po ustawieniu trybu Prisma kolejnosc lokalna jest nastepujaca:

```powershell
cd C:\Users\justy\WebstormProjects\untitled9
docker compose up -d postgres
cmd /c npm run prisma:generate
cmd /c npm run prisma:push
cmd /c npm run dev
```

`prisma:push` jest potrzebne po postawieniu nowego wolumenu bazy lub po zmianie `prisma/schema.prisma`. Przy normalnym ponownym uruchomieniu aplikacji nie trzeba wykonywac go ponownie:

```powershell
docker compose up -d postgres
cmd /c npm run dev
```

Po zmianie trybu danych nalezy zatrzymac poprzednie `npm run dev` przez `Ctrl+C` i uruchomic proces ponownie.

## 12. Bezpieczenstwo

### 12.1. Zaimplementowane zabezpieczenia

- MQTT do AWS IoT z TLS/mTLS i osobnymi clientId procesow.
- JWT access token oraz refresh cookie HttpOnly.
- Hashowanie hasel Argon2.
- Hash refresh tokenu po stronie backendu.
- Guard JWT na prywatnych endpointach.
- Guard rol systemowych oraz kontrola roli per urzadzenie w serwisach.
- Globalna walidacja DTO i odrzucanie dodatkowych pol.
- Helmet, CORS z ograniczonym originem i compression.
- Wewnetrzny ingest zabezpieczony naglowkiem `x-iot-ingest-secret`.
- Walidacja topicu MQTT, deviceId i typu JSON.
- `.gitignore` wyklucza `.env`, pliki `*.pem`, `*.key`, `*.crt`, `*.p12`, `*.pfx`, `*.cert`, katalogi `AWS-KEYS`, `certs` i `secrets`.

### 12.2. Reguly AWS IoT Policy

Profesjonalny model powinien rozdzielac tozsamosci:

1. Certyfikat STM32 moze laczyc sie tylko jako dane urzadzenie i publikowac/subskrybowac tylko jego topic namespace.
2. Certyfikat workera powinien miec prawo subskrypcji tylko do kontrolowanych wildcardow i publikacji tylko wtedy, gdy jest to potrzebne.
3. Certyfikat API powinien miec prawo publikacji tylko na topicach `cmd`,
   Named Shadow `config/update` i wymaganych operacjach serwisowych.
4. Zadna polityka nie powinna stosowac globalnego `iot:*` i topic `#` bez ograniczenia.
5. Certyfikaty aplikacji i STM32 powinny byc rozne; kompromitacja jednego nie daje dostepu do drugiego.

### 12.3. Dalsze zalecenia bezpieczenstwa

- Produkcyjne sekrety przez AWS Secrets Manager, Parameter Store lub bezpieczny sekret CI/CD.
- Rotacja certyfikatow i plan uniewaznienia po utracie urzadzenia.
- Ograniczenia rozmiaru MQTT payload i rate limit na telemetry/logi.
- Nieumieszczanie w logach hasel, tokenow, kluczy, certyfikatow, AWS endpointow wraz z materialem dostepowym ani cial requestow zawierajacych dane prywatne.
- HTTPS dla frontendu i API w produkcji.
- Backup bazy PostgreSQL oraz test odtwarzania.
- Audyt komend z poprawnym potwierdzeniem wykonania przez `cmd/result`.

## 13. Docker

### 13.1. Definicja Compose

`docker-compose.yml` zawiera cztery uslugi:

| Usluga     | Rola                                                     |
| ---------- | -------------------------------------------------------- |
| `postgres` | PostgreSQL 16, healthcheck `pg_isready`, wolumen danych. |
| `api`      | Obraz NestJS, port 3000.                                 |
| `worker`   | Obraz workera MQTT/SQS.                                  |
| `web`      | Build Vue podawany przez Nginx, port 8080.               |

### 13.2. Rekomendacja dla lokalnego rozwoju

W obecnym projekcie najstabilniejszy sposob realnego testu AWS na Windows to:

```text
Postgres w Dockerze + API/worker/web lokalnie przez npm run dev
```

Powody:

- prywatne sciezki Windows do certyfikatow nie sa automatycznie dostepne wewnatrz kontenera Linux,
- kontener API/worker wymaga osobnego, bezpiecznego montowania certyfikatow lub menedzera sekretow,
- obrazy Node Alpine i silnik Prisma moga wymagac dodatkowego dopasowania bibliotek OpenSSL w runtime.

Pelny `docker compose up -d` jest dobrym materialem architektonicznym, ale do realnego MQTT nalezy najpierw dopracowac sekrety i runtime kontenerow. Nie nalezy kopiowac prywatnych certyfikatow do obrazu Docker.

## 14. Zmienne konfiguracyjne - opis bez wartosci prywatnych

Prywatny `.env` nie jest czescia repozytorium. Poniżej tylko znaczenie nazw:

| Grupa          | Zmienne                                                                            | Znaczenie                                                             |
| -------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Aplikacja      | `NODE_ENV`, `APP_DATA_MODE`, `API_PORT`, `FRONTEND_ORIGIN`                         | Tryb procesu, tryb danych, port API i dozwolony origin.               |
| Frontend       | `VITE_API_URL`, `VITE_REALTIME_URL`                                                | Adres REST i Socket.IO widziany przez browser.                        |
| Baza           | `DATABASE_URL`                                                                     | Polaczenie Prisma do PostgreSQL.                                      |
| Sesja          | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `COOKIE_SECURE`                         | Sekrety tokenow i polityka cookie.                                    |
| AWS            | `AWS_REGION`, `AWS_IOT_REGION`, `AWS_IOT_ENDPOINT`, `AWS_IOT_TOPIC_PREFIX`         | Region, endpoint i namespace MQTT.                                    |
| MQTT aplikacji | `AWS_IOT_API_CLIENT_ID`, `AWS_IOT_CLIENT_ID`, `AWS_IOT_RECONNECT_MS`               | Tozsamosci i reconnect API/workera.                                   |
| mTLS           | `AWS_IOT_CERT_PATH`, `AWS_IOT_KEY_PATH`, `AWS_IOT_CA_PATH`                         | Lokalne odwolania do materialu certyfikatu. Nie wolno ich commitowac. |
| Ingest         | `IOT_INGEST_URL`, `IOT_INGEST_SECRET`, `API_INTERNAL_URL`                          | Bezpieczne polaczenie worker -> API.                                  |
| SQS/S3         | `AWS_SQS_TELEMETRY_QUEUE_URL`, `AWS_S3_FIRMWARE_BUCKET`, `WORKER_POLL_INTERVAL_MS` | Opcjonalna kolejka i przechowywanie firmware.                         |

Zasada obowiazujaca w tym projekcie: sekretow, prywatnych `.env`, plikow `.pem`, `.key`, `.crt`, tokenow i hasel nie wolno pokazywac w rozmowach, commitach, dokumentacji, screenach ani logach.

## 15. Testy i kontrola jakosci

### 15.1. Testy automatyczne

Zestaw Vitest obejmuje 18 testów w 5 plikach. Pokrywa między innymi:

- ingest statusu, telemetrii, alertu i diagnostyki,
- odrzucenie zlej telemetrii bez pol liczbowych,
- zapis telemetry do Prisma (`createMany`) i aktualizacje urzadzenia,
- odtworzenie Device i Telemetry ze stanu trwałego przy starcie API,
- wysylke komendy `set_led` i zapis Command/Event,
- odrzucenie komendy przed publikacja, gdy uzytkownik nie ma przypisania,
- emisje kanalu i payloadu przez `RealtimeGateway`.
- publikację kompletnej koperty `state.desired` do Named Shadow `config`,
- walidację `state.reported`, ingest oraz status synchronizacji,
- odrzucenie niepełnego payloadu reported config.

W tym etapie lokalnie pomyslnie przeszly:

```text
npm run test
npm run typecheck
npm run lint
npm run format
```

### 15.2. Komendy deweloperskie

Na Windows `cmd /c npm ...` omija problem PowerShell execution policy dla `npm.ps1`.

```powershell
cmd /c npm run test
cmd /c npm run typecheck
cmd /c npm run lint
cmd /c npm run format
cmd /c npm run build
cmd /c npm run prisma:generate
cmd /c npm run prisma:push
```

`npm run dev` uruchamia rownolegle trzy procesy:

```text
API     -> NestJS
WEB     -> Vite
WORKER  -> MQTT/SQS
```

### 15.3. CI GitHub Actions

Workflow uruchamia sie przy push do `main` oraz przy pull request. Kroki:

1. checkout,
2. Node.js 20 z cache npm,
3. `npm install`,
4. `npm run prisma:generate`,
5. lint,
6. kontrola Prettier,
7. typecheck,
8. Vitest,
9. build API, worker i web,
10. build trzech obrazow Docker.

Wszelkie ostrzezenie Prettier blokuje workflow, dlatego po zmianach kodu nalezy przed pushem uruchomic `npm run format` lub `npm run format:write`.

## 16. Rekomendowane testy manualne end-to-end

### 16.1. Status

1. Uruchomic Postgres i aplikacje w trybie Prisma.
2. Uruchomic STM32.
3. Potwierdzic w terminalu workera `AWS IoT MQTT message received` dla `/status`.
4. Potwierdzic `forwarded to backend`.
5. Sprawdzic, czy Dashboard/Urzadzenia pokazuje ONLINE i aktualny czas kontaktu.
6. Zrestartowac API i sprawdzic zachowanie danych po hydracji PostgreSQL.

### 16.2. Telemetria

1. STM32 publikuje poprawny JSON z przynajmniej jedna liczba.
2. Worker odbiera topic `/telemetry`.
3. API zwraca sukces ingestu, a terminal workera nie pokazuje 400.
4. Telemetria wskakuje automatycznie do tabeli i wykresu bez F5.
5. Po restarcie API dane pozostaja widoczne.

### 16.3. Alarm i diagnostyka

1. Opublikowac alarm z severity, code i message.
2. Sprawdzic kolor/status w widoku Alarmy i licznik krytyczny na dashboardzie.
3. Opublikowac log z level/message/source.
4. Sprawdzic filtr poziomu logu i czas.

### 16.4. Komenda LED

1. W AWS MQTT Test Client zasubskrybowac `iot/v1/dev/devices/+/cmd`.
2. Wejsc w szczegoly tego samego urzadzenia w aplikacji.
3. Kliknac `LED on`.
4. Sprawdzic log API `AWS IoT MQTT message published`.
5. Sprawdzic payload w MQTT Test Client.
6. Sprawdzic fizyczny efekt LED na plytce.
7. Powtorzyc dla `LED off`.

### 16.5. Konfiguracja

1. Zmienić frequency, listę metryk, log level lub keep-alive w widoku Konfiguracja.
2. Sprawdzić wersjonowaną kopertę w `state.desired` Named Shadow `config`.
3. W UART potwierdzić `MQTT CONFIG: applied version=...`.
4. Sprawdzić `state.reported` ze statusem `APPLIED` oraz zgodnymi wersjami.
5. Potwierdzić automatyczną zmianę statusu w UI z `PENDING` na `APPLIED`.
6. Zrestartować STM32 i sprawdzić log `CONFIG: loaded version=...` oraz zachowanie interwału telemetrii.
7. Wysłać wartość spoza zakresu i potwierdzić `REJECTED` bez utraty poprzedniego stanu.
8. W kontrolowanym teście przerwać zasilanie podczas zapisu i sprawdzić odzyskanie poprawnego slotu Flash.

## 17. Ograniczenia, ktore nalezy uczciwie opisac

1. Aplikacja jest funkcjonalnym MVP/hybryda, a nie calkowicie przepieta produkcyjnie na repozytoria Prisma.
2. Authentication i czesc formularzy nadal opieraja sie o `MockDataStore`; pelna trwalosc wszystkich modulow pozostaje praca rozwojowa.
3. Named Device Shadow wymaga wdrozenia aktualnej polityki AWS przed testem na
   istniejacym certyfikacie urzadzenia.
4. AWS IoT Jobs oraz HTTPS Flash staging sa zaimplementowane; uruchomienie
   pobranego firmware przez bootloader pozostaje rozszerzeniem.
5. Fleet Provisioning jest zaimplementowany, ale pelny first-boot czystej plytki
   wymaga osobnego kontrolowanego testu.
6. `cmd/result` obsługuje komendy LED, provisioning i czasowy tryb interakcji.
7. MQTT worker bez endpointu przechodzi w tryb mock/SQS, co jest poprawne dla developmentu, ale nie jest testem AWS.
8. Pelny Docker Compose wymaga dalszej konfiguracji certyfikatow i obrazu runtime dla realnego AWS na Windows.

## 18. Plan dalszych prac

### Priorytet A - zamkniecie dobrego MVP

1. **Testy integracyjne**: zebrać screeny, logi, payloady i wyniki powtórzeń dla telemetrii, alarmu, logu, LED i konfiguracji.
2. **Test power-loss konfiguracji**: przerwać zapis pomiędzy erase/program/verify i potwierdzić wybór poprzedniego slotu.
3. **Trwała warstwa danych**: rozszerzyć Prisma na auth, provisioning, joby i firmware lub jawnie ograniczyć zakres MVP w pracy.

### Priorytet B - funkcje inzynierskie STM32/AWS

1. Throttling telemetrii i logow wedlug kosztow i wymagan.
2. Alarmy/warnings/critical events w firmware wraz z ograniczeniem spamowania.
3. Wielogodzinny test zużycia i powtórzeń dual-slot Flash dla aktualnej konfiguracji.
4. Prawdziwe AWS IoT Jobs, pobranie pliku, retry/resume, weryfikacja rozmiaru i checksum.
5. Bezpieczny provisioning first boot z identyfikacja serial/claim i ograniczeniem prob.
6. Tryb pelnej interakcji/serwisowy z jasno zdefiniowanym czasem i kryteriami uruchomienia.

### Priorytet C - wdrozenie i profesjonalizacja

1. PostgreSQL AWS RDS dla produkcji; jedna baza na srodowisko, nie osobna per usluga.
2. Osobne srodowiska local/staging/production.
3. Sekrety w AWS Secrets Manager oraz montowanie ich do API/workera bez obrazu Docker.
4. API i worker jako osobne kontenery, frontend jako statyczny Nginx/CDN.
5. Backup, monitoring, healthcheck, metryki i alarmowanie.
6. Retencja telemetrii/logow i analiza kosztow AWS.

## 19. Material do pracy inzynierskiej

Na podstawie aplikacji mozna bezposrednio opisac:

- architekture wielowarstwowa frontend/API/worker/database/cloud/device,
- REST i MQTT jako dwa komplementarne interfejsy,
- TLS/mTLS oraz rozdzielenie certyfikatow aplikacji i STM32,
- role uzytkownikow i uprawnienia per urzadzenie,
- pipeline telemetryczny od firmware do UI,
- model danych, indeksy i retencje danych w pamieci,
- polaczenie PostgreSQL i Prisma,
- desired/reported configuration jako wzorzec synchronizacji,
- provisioning z tokenem, TTL i limitem prob,
- joby i plan OTA,
- automatyczne odswiezanie UI przez WebSocket,
- testy jednostkowe, CI i konteneryzacje.

Rozdzialy opisowe, ktore jeszcze trzeba przygotowac poza kodem:

1. przeglad literatury i rynku zdalnego zarzadzania IoT,
2. wymagania funkcjonalne i niefunkcjonalne,
3. uzasadnienie wyboru AWS IoT, MQTT, TLS/mTLS, NestJS, Vue i PostgreSQL,
4. diagramy architektury i sekwencji dla telemetrii, komendy, provisioningu i OTA,
5. analiza kosztow: czestotliwosc telemetry, logi, joby, S3, SQS/RDS,
6. plan testow wraz z wynikami i dowodami,
7. wnioski, ograniczenia oraz plan rozwoju.

## 20. Minimalna definicja gotowosci obecnego etapu

Obecny etap mozna uznac za zakonczony, gdy zostana udokumentowane nastepujace dowody:

- STM32 laczy sie z AWS IoT po certyfikacie.
- Worker laczy sie z AWS IoT po osobnym certyfikacie i subskrybuje poprawne topiki.
- STM32 publikuje status, a aplikacja pokazuje ONLINE.
- STM32 publikuje telemetrie, a aplikacja widzi ja automatycznie i po restarcie API.
- STM32 publikuje alarm i log, a aplikacja je pokazuje.
- Operator z uprawnieniem klika `LED on`/`LED off`.
- API publikuje payload `set_led` na topic `cmd`.
- AWS IoT Test Client widzi komende.
- STM32 wykonuje komende fizycznie.
- PostgreSQL przechowuje dane telemetryczne i komendy.

Najwazniejszym nastepnym rozszerzeniem jest `cmd/result`, bo zamienia komunikacje jednokierunkowa w sledzalny, audytowalny proces komendy.

## 21. Stan firmware STM32H753

Ten rozdzial opisuje aktualny stan czesci urzadzeniowej, czyli firmware uruchamianego na plytce STM32H753. Opis nie zawiera certyfikatow, kluczy prywatnych ani pelnych danych dostepowych.

### 21.1. Rola firmware w systemie

Firmware STM32H753 pelni role klienta IoT, ktory laczy sie z AWS IoT Core przez Ethernet, TLS/mTLS i MQTT. Urzadzenie publikuje stan oraz dane diagnostyczne, a takze subskrybuje topic komend wysylanych z aplikacji.

Potwierdzony tor komunikacyjny po stronie urzadzenia:

```text
STM32H753
  -> Ethernet RMII / PHY LAN8742
  -> LwIP
  -> DNS
  -> TCP 8883
  -> TLS/mTLS mbedTLS
  -> MQTT
  -> AWS IoT Core
```

W druga strone:

```text
AWS IoT Core
  -> MQTT topic cmd
  -> STM32H753
  -> wykonanie komendy
```

### 21.2. Potwierdzone funkcje firmware

| Obszar             | Stan                 | Szczegoly                                                                                                    |
| ------------------ | -------------------- | ------------------------------------------------------------------------------------------------------------ |
| Start RTOS         | Dziala               | Firmware startuje FreeRTOS i uruchamia glowny task aplikacyjny.                                              |
| Ethernet           | Dziala               | PHY LAN8742, RMII, link UP, obsluga przerwania ETH i odbior ramek przez LwIP.                                |
| IP                 | Dziala               | Urzadzenie pracuje na statycznym IP w sieci lokalnej.                                                        |
| ARP/ICMP           | Dziala               | Urzadzenie odpowiada na ping i jest widoczne w sieci lokalnej.                                               |
| DNS                | Dziala               | Firmware rozwiazuje endpoint AWS IoT Core przez LwIP DNS.                                                    |
| TCP                | Dziala               | Socket TCP laczy sie z AWS IoT Core na porcie 8883.                                                          |
| TLS/mTLS           | Dziala               | mbedTLS wykonuje handshake, weryfikuje certyfikat serwera AWS i uzywa certyfikatu klienta.                   |
| MQTT CONNECT       | Dziala               | AWS IoT Core zwraca poprawny CONNACK.                                                                        |
| MQTT SUBSCRIBE     | Dziala               | Firmware subskrybuje topic komend urzadzenia.                                                                |
| MQTT PUBLISH       | Dziala               | Firmware publikuje status/testowy payload do AWS IoT Core.                                                   |
| Komenda LED        | Potwierdzona testowo | Aplikacja publikuje `set_led`, a STM32 odbiera komende i wykonuje akcje fizycznie.                           |
| Debug UART         | Dziala               | Logi sa przesylane do PuTTY, ale nie sa juz bezposrednio blokujacym elementem logiki sieciowej.              |
| Kolejkowanie logow | Dziala               | Wprowadzono model producent-konsument: watki wrzucaja logi do kolejek, a jeden task debugowy obsluguje UART. |

### 21.3. Najwazniejsze poprawki wykonane w firmware

W toku uruchamiania komunikacji sieciowej i chmurowej wprowadzono nastepujace zmiany:

- przeniesienie pracy LwIP do srodowiska FreeRTOS,
- ustawienie statycznego IP oraz reczne ustawienie DNS,
- poprawki w obsludze Ethernet IRQ,
- stabilizacja pamieci LwIP i obszarow uzywanych przez DMA,
- poprawka adresu MAC i jego przechowywania,
- ograniczenie logow w sciezce Ethernet,
- dodanie licznikow diagnostycznych ETH/LwIP,
- dodanie RNG potrzebnego dla TLS,
- integracja mbedTLS z certyfikatami AWS IoT,
- zastapienie blokujacego polaczenia TCP wlasnym socketem LwIP,
- podpiecie wlasnych funkcji BIO `send`/`recv` do mbedTLS,
- skrocenie timeoutow TCP/TLS i ograniczenie blokujacych fragmentow,
- podzial handshake TLS na kroki diagnostyczne,
- sprawdzenie pary certyfikat-klucz,
- ustawienie czasu systemowego dla poprawnej walidacji certyfikatow,
- uporzadkowanie topicow MQTT w pliku `mqtt_topics.h`,
- zabezpieczenie repozytorium przed commitowaniem certyfikatow i kluczy.

### 21.4. Pliki firmware istotne dla integracji

Najwazniejsze pliki po stronie STM32:

| Plik                        | Rola                                                                             |
| --------------------------- | -------------------------------------------------------------------------------- |
| `Core/Src/main.c`           | Start RTOS, LwIP, konfiguracja sieci i wywolanie testow TLS/MQTT.                |
| `Core/Src/tls_client.c`     | DNS, TCP, TLS, MQTT, telemetria, komendy oraz parser desired/reported config.    |
| `Core/Inc/tls_client.h`     | Interfejs klienta TLS/MQTT.                                                      |
| `Core/Inc/mqtt_topics.h`    | Centralna definicja topicow MQTT urzadzenia.                                     |
| `Core/Src/device_config.c`  | Walidacja, stan runtime, dual-slot Flash, generacja i CRC konfiguracji.          |
| `Core/Inc/device_config.h`  | Typy, zakresy i publiczny interfejs konfiguracji urządzenia.                     |
| `STM32H753ZITX_FLASH.ld`    | Rezerwuje ostatnie 256 KiB Flash na dwa sloty konfiguracji.                      |
| `Core/Src/debug_logger.c`   | Nieblokujace logowanie przez kolejki i task debugowy.                            |
| `Core/Inc/debug_logger.h`   | Interfejs logowania diagnostycznego.                                             |
| `LWIP/Target/ethernetif.c`  | Warstwa Ethernet/LwIP, DMA, MAC i liczniki diagnostyczne.                        |
| `Core/Src/stm32h7xx_it.c`   | Obsluga przerwania Ethernet.                                                     |
| `Core/Src/syscalls.c`       | Funkcje systemowe wymagane m.in. przez biblioteki C/mbedTLS.                     |
| `Core/Inc/aws_iot_config.h` | Lokalna konfiguracja AWS IoT, nieprzeznaczona do publicznego commita.            |
| `Core/Inc/aws_certs.h`      | Certyfikaty i klucz osadzone w firmware, nieprzeznaczone do publicznego commita. |

Pliki `aws_iot_config.h`, `aws_certs.h`, `*.pem`, `*.key` i `*.crt` musza pozostac poza repozytorium publicznym lub byc ignorowane przez `.gitignore`.

### 21.5. Topiki MQTT po stronie STM32

Firmware korzysta z ujednoliconego schematu:

```text
iot/{env}/devices/{deviceId}/{channel}
```

Dla aktualnego prototypu:

```text
env      = dev
deviceId = stm32h753zi-dev-01
```

Topic bazowy:

```text
iot/v1/dev/devices/stm32h753zi-dev-01
```

STM32 publikuje docelowo:

```text
iot/v1/dev/devices/stm32h753zi-dev-01/status
iot/v1/dev/devices/stm32h753zi-dev-01/telemetry
iot/v1/dev/devices/stm32h753zi-dev-01/alerts
iot/v1/dev/devices/stm32h753zi-dev-01/diagnostics
```

STM32 subskrybuje:

```text
iot/v1/dev/devices/stm32h753zi-dev-01/cmd
$aws/things/stm32h753zi-dev-01/shadow/name/config/get/accepted
$aws/things/stm32h753zi-dev-01/shadow/name/config/get/rejected
$aws/things/stm32h753zi-dev-01/shadow/name/config/update/delta
$aws/things/stm32h753zi-dev-01/shadow/name/config/update/accepted
$aws/things/stm32h753zi-dev-01/shadow/name/config/update/rejected
$aws/things/stm32h753zi-dev-01/jobs/...
```

W obecnym tescie potwierdzone sa co najmniej:

```text
iot/v1/dev/devices/stm32h753zi-dev-01/status
iot/v1/dev/devices/stm32h753zi-dev-01/cmd
```

### 21.6. Aktualny payload publikowany przez STM32

Obecnie firmware publikuje testowy status MQTT w rodzaju:

```json
{
  "thing": "stm32h753zi-dev-01",
  "event": "mqtt_test",
  "tick": 7928
}
```

Payload ten potwierdza, ze:

- STM32 zestawil MQTT po TLS,
- AWS IoT Core przyjal publikacje,
- worker/aplikacja moze odebrac komunikat,
- topic ma poprawna strukture.

Docelowo testowy payload powinien zostac zastapiony przez status i telemetrie zgodne z kontraktami aplikacji.

### 21.7. Docelowy status urzadzenia

Rekomendowany payload `status`:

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

Minimalne pola wymagane przez aplikacje:

- `deviceId`,
- `ts`,
- `state`,
- `uptimeMs`.

### 21.8. Docelowa telemetria STM32

Rekomendowany payload `telemetry`:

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

Na etapie MVP wartosci moga byc:

- odczytane z prawdziwych peryferiow, jesli sa dostepne,
- symulowane w firmware,
- liczone diagnostycznie, np. `uptime`, wolny heap, stan linku, liczniki ramek.

Wazne jest, aby aplikacja otrzymywala poprawny JSON i zapisywala go jako dane realnego urzadzenia, a nie statyczny mock.

### 21.9. Komendy z aplikacji do STM32

Firmware subskrybuje topic:

```text
iot/v1/dev/devices/stm32h753zi-dev-01/cmd
```

Obecnie testowana komenda:

```json
{
  "commandId": "cmd-wygenerowany-uuid",
  "type": "set_led",
  "value": true,
  "requestedAt": 1780000000
}
```

Dzialanie potwierdzone testowo:

- aplikacja publikuje `set_led`,
- AWS IoT Core przyjmuje payload,
- STM32 odbiera wiadomosc,
- STM32 wykonuje akcje LED.

Do dopisania po stronie STM32 pozostaje formalny topic odpowiedzi `cmd/result`.

### 21.10. Zalecany `cmd/result`

Nastepny krok po stronie firmware to publikacja wyniku komendy:

```text
iot/v1/dev/devices/stm32h753zi-dev-01/cmd/result
```

Przykladowy payload:

```json
{
  "deviceId": "stm32h753zi-dev-01",
  "commandId": "cmd-wygenerowany-uuid",
  "status": "ACKED",
  "message": "LED switched on",
  "executedAt": 1780000005
}
```

Wymagania:

- firmware musi przepisac `commandId` z otrzymanej komendy,
- status powinien miec wartosc `ACKED` albo `FAILED`,
- w przypadku bledu nalezy wypelnic `message`,
- aplikacja powinna skorelowac odpowiedz z rekordem `Command`.

### 21.11. Diagnostyka i logowanie w firmware

Firmware zostal zmieniony tak, aby diagnostyka nie blokowala krytycznych watkow sieciowych:

- watki robocze nie pisza bezposrednio na UART,
- logi trafiaja do kolejek,
- jeden task debugowy jest wlascicielem UART,
- przepelnienie kolejki nie zatrzymuje programu,
- utracone logi sa liczone i raportowane zbiorczo.

Ten mechanizm byl wazny, poniewaz blokujacy UART mogl zmieniac timing DNS/TCP/TLS i powodowac niestabilne zachowanie widoczne w PuTTY.

Model logowania mozna opisac jako klasyczny model producent-konsument:

```text
watki FreeRTOS -> kolejki logow -> DebugTask -> UART/RS -> PuTTY
```

### 21.12. Obecne ograniczenia firmware

Firmware nie jest jeszcze pelna wersja produkcyjna. Aktualne ograniczenia:

- telemetria ma poprawny kontrakt, ale wartości są nadal symulowane zamiast pobierane z docelowych czujników,
- parser komend obsługuje obecnie testowe `set_led`, a nie pełny katalog operacji,
- `cmd/result` działa dla `set_led`, lecz wymaga rozszerzenia razem z kolejnymi komendami,
- konfiguracja desired/reported działa dla kontraktu v1, jednak test power-loss dual-slot Flash musi zostać wykonany na sprzęcie,
- ustawienia diagnostyki są przechowywane, ale firmware nie publikuje jeszcze pełnego kanału `diagnostics`,
- jobs/firmware update nie sa jeszcze realnym OTA,
- certyfikaty sa osadzone lokalnie w firmware i nie ma jeszcze produkcyjnego provisioning,
- brak dlugich testow stabilnosci, reconnectu i retencji logow.

### 21.13. Najblizsze kroki po stronie STM32

Priorytetowe prace:

1. Podłączyć rzeczywiste źródła telemetrii zamiast wartości symulowanych.
2. Dodać alarmy i diagnostykę publikowane przez MQTT z limitowaniem częstotliwości.
3. Wykonać sprzętowy test power-loss i serię wielokrotnych zmian konfiguracji.
4. Rozszerzyć parser `cmd` i `cmd/result` o kolejne operacje serwisowe.
5. Dodać reconnect MQTT/TLS po zerwaniu połączenia.
6. Przeprowadzić test długotrwały, np. kilka godzin pracy z cykliczną telemetrią.
7. Przygotować etap jobów: pobranie pliku, zapis do Flash, retry i checksum.

### 21.14. Minimalna definicja gotowosci firmware

Czesc STM32 mozna uznac za domknieta dla MVP, gdy:

- STM32 po starcie publikuje `status`,
- aplikacja pokazuje urzadzenie jako `ONLINE`,
- STM32 publikuje `telemetry`,
- aplikacja zapisuje i pokazuje telemetrie,
- aplikacja wysyla `set_led`,
- STM32 wykonuje akcje fizycznie,
- STM32 publikuje `cmd/result`,
- aplikacja pokazuje wynik wykonania komendy,
- po chwilowej utracie polaczenia firmware potrafi ponowic MQTT albo przynajmniej bezpiecznie przejsc w stan bledu,
- logowanie diagnostyczne nie blokuje sieci ani TLS.

W obecnym stanie najwiekszy postep po stronie STM32 jest juz wykonany: warstwy Ethernet, IP, DNS, TCP, TLS i MQTT dzialaja. Dalsze prace dotycza glownie logiki aplikacyjnej, kontraktow payloadow i stabilizacji produkcyjnej.
