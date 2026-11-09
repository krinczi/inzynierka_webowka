# Operacje produkcyjne aplikacji IoT Manager

## Migracje bazy danych

Schemat jest wersjonowany w `prisma/migrations`. Nowe środowisko uruchamia wyłącznie:

```powershell
npm run prisma:migrate:deploy
```

`prisma db push` pozostaje narzędziem prototypowym i nie może być częścią wdrożenia produkcyjnego. Każda zmiana schematu wymaga osobnej migracji utworzonej w środowisku developerskim przez `npm run prisma:migrate -- --name <opis>` oraz przeglądu wygenerowanego SQL.

Istniejąca baza utworzona wcześniej przez `db push` musi zostać najpierw porównana z bieżącym schematem. Dopiero po potwierdzeniu zgodności bazową migrację oznacza się jednorazowo jako zastosowaną:

```powershell
npx prisma migrate resolve --applied 202608260001_baseline
```

Polecenia `resolve` nie należy wykonywać na nowej, pustej bazie.

## Backup i odtwarzanie

Backup wykonuje `tools/operations/backup-postgres.ps1`. Skrypt tworzy archiwum w formacie custom, sprawdza je przez `pg_restore --list` i podaje SHA-256. Hasło jest pobierane wyłącznie z `DATABASE_URL` i nie trafia do repozytorium ani nazwy pliku.

Zalecany harmonogram:

- pełny backup co 24 godziny,
- retencja lokalna 30 dni,
- co najmniej jedna zaszyfrowana kopia w osobnej lokalizacji,
- kwartalny test odtworzenia na odizolowanej bazie,
- backup bezpośrednio przed każdą migracją produkcyjną.

Odtworzenie wykonuje `tools/operations/restore-postgres.ps1`. Wymaga jawnego przełącznika `-ConfirmRestore`, ponieważ czyści obiekty docelowej bazy. Najpierw należy wskazać testową bazę i zweryfikować sumę SHA-256 oraz listę obiektów.

## Retencja danych aplikacyjnych

API cyklicznie usuwa telemetrię i diagnostykę starszą niż wartości:

- `TELEMETRY_RETENTION_DAYS` — domyślnie 90 dni,
- `DIAGNOSTIC_LOG_RETENTION_DAYS` — domyślnie 30 dni,
- `RETENTION_INTERVAL_MS` — domyślnie 6 godzin.

Zdarzenia, historia jobów, konfiguracji i komend nie są objęte tym automatycznym czyszczeniem, ponieważ stanowią ślad audytowy. Ich archiwizację należy ustalić na podstawie wymagań prawnych i pojemności środowiska.

## Sekrety i HTTPS

Profil produkcyjny wymusza długie, różne sekrety JWT i ingest, `COOKIE_SECURE=true`, origin HTTPS, PostgreSQL oraz kompletną konfigurację AWS IoT. Brak endpointu, wersjonowanego prefiksu topiców, magazynu firmware, allowlisty provisioning lub ścieżek certyfikatów zatrzymuje start API zamiast uruchamiać częściowo działający system. Worker produkcyjny analogicznie odmawia startu bez MQTT albo SQS i bez trwałego magazynu kolejki MQTT.

Nginx kończy TLS i przekazuje `/api` oraz Socket.IO do API. Certyfikat HTTPS i klucze AWS IoT są montowane tylko do odczytu i nie są budowane w obrazach. Access token istnieje wyłącznie w pamięci karty przeglądarki; po odświeżeniu strony jest odtwarzany przy użyciu rotowanego refresh cookie `HttpOnly`.

Publiczna rejestracja jest w produkcji domyślnie wyłączona (`PUBLIC_REGISTRATION_ENABLED=false`). Jej świadome włączenie wymaga równoległego ustawienia `VITE_PUBLIC_REGISTRATION_ENABLED=true` na etapie budowania frontendu. Endpointy logowania, rejestracji i odświeżania sesji mają osobne limity prób, a nowe hasło musi mieć co najmniej 12 znaków, małą i wielką literę, cyfrę oraz znak specjalny.

Lokalne wartości można rotować bez wypisywania ich na ekran przez `tools/security/rotate-local-secrets.ps1`. Po rotacji wszystkie istniejące sesje logowania stają się nieważne, co jest zachowaniem oczekiwanym.

## Kolejność wdrożenia

1. Zweryfikować backup i zmienne środowiskowe.
2. Uruchomić `prisma migrate deploy` jako osobny krok zakończony sukcesem.
3. Uruchomić API i sprawdzić `/api/operations/ready`.
4. Uruchomić worker; jego bufor ponowi wiadomości odebrane przed gotowością API.
5. Uruchomić reverse proxy HTTPS i wykonać test logowania, telemetrii oraz potwierdzenia komendy.

## Health, readiness i metryki

- `GET /api/operations/health` jest lekkim liveness probe i nie ujawnia poświadczeń.
- `GET /api/operations/ready` sprawdza PostgreSQL, gdy `APP_DATA_MODE=prisma`.
- `GET /api/operations/metrics` jest dostępne wyłącznie dla `SYSTEM_ADMIN`.
- `POST /api/operations/retention/run` pozwala administratorowi kontrolowanie uruchomić retencję.

Metryki operacyjne obejmują ostatnie uruchomienie retencji, utrzymanie certyfikatów oraz okresowy proces wygaszania niepotwierdzonych komend.

## Trwałe przekazywanie MQTT do API

W trybie bezpośredniego MQTT worker przechowuje kolejkę w pliku wskazanym przez `WORKER_INGEST_BUFFER_PATH`. Profil Docker używa osobnego wolumenu `worker-ingest-state`, dzięki czemu wiadomości oczekujące na API przetrwają restart kontenera. Zapis stanu wykorzystuje plik tymczasowy, `fsync` oraz atomową zmianę nazwy.

- błędy sieciowe, HTTP 408, 425, 429 oraz 5xx są ponawiane z wykładniczym opóźnieniem,
- trwałe odpowiedzi 4xx trafiają od razu do dead-letter zamiast blokować kolejkę,
- po przekroczeniu liczby prób wiadomość również trafia do dead-letter,
- przy przepełnieniu w pierwszej kolejności usuwana jest telemetria, a usunięty rekord zostaje zachowany w dead-letter,
- pojemność kolejki i dead-letter kontrolują `WORKER_INGEST_BUFFER_CAPACITY` oraz `WORKER_INGEST_DEAD_LETTER_CAPACITY`.

Administrator systemu może przeglądać DLQ, ponawiać pojedyncze lub wszystkie wpisy oraz usuwać wpisy z poziomu widoku **Diagnostyka**. API nie czyta bezpośrednio pliku workera: komunikuje się z jego prywatnym interfejsem `WORKER_ADMIN_URL`, zabezpieczonym osobnym sekretem `WORKER_ADMIN_SECRET`. Port administracyjny nie powinien być publikowany poza prywatną sieć kontenerów. Payload może zawierać dane diagnostyczne urządzenia, dlatego wolumen oraz dostęp do panelu należy traktować jak dane operacyjne.

## Obecność urządzeń

API wykonuje niezależny od otwierania widoków sweep obecności co `PRESENCE_SWEEP_INTERVAL_MS` (domyślnie 15 s). Timeout jest adaptacyjny: uwzględnia częstotliwość telemetrii i MQTT keep-alive, ale nigdy nie jest krótszy niż `DEVICE_ONLINE_TIMEOUT_MS`. Po przekroczeniu limitu API trwale ustawia `connectionStatus=OFFLINE`, zeruje `awsIotConnected` i publikuje zdarzenie realtime `iot.status` ze źródłem `presence-timeout`. Ponowne status/telemetria z urządzenia automatycznie przywracają `ONLINE`.

## Sesje użytkowników

Każde logowanie tworzy oddzielny rekord `AuthSession`. Refresh token jest przechowywany wyłącznie jako hash, rotowany w obrębie tej samej sesji i unieważniany tylko dla bieżącej przeglądarki podczas wylogowania. Logowanie na drugim komputerze nie unieważnia pierwszej sesji. Usunięcie użytkownika kaskadowo usuwa jego sesje.

## Test całego łańcucha

`npm run test:system` tworzy izolowany zestaw kontenerów: PostgreSQL, lokalny broker MQTT, migracje, API, worker i emulator urządzenia. Test publikuje status oraz telemetrię przez ten sam kontrakt topiców, a następnie loguje się do API i sprawdza dane odczytane z PostgreSQL. Po zakończeniu usuwa wyłącznie kontenery i wolumen utworzone przez projekt `iot-manager-system-test`.

Opcjonalny `npm run test:system:aws-stm` sprawdza realną drogę aplikacja → AWS IoT → STM32 → worker → API. Wymaga już uruchomionego środowiska i świadomego ustawienia `SYSTEM_TEST_API_URL`, `SYSTEM_TEST_EMAIL`, `SYSTEM_TEST_PASSWORD` oraz `SYSTEM_TEST_DEVICE_ID`; skrypt nie zawiera ani nie zapisuje poświadczeń.

Plik bufora może zawierać diagnostykę i dane urządzeń, dlatego wolumen należy objąć taką samą kontrolą dostępu i szyfrowaniem dysku jak bazę danych. Uszkodzony format pliku zatrzymuje worker; nie jest automatycznie zerowany, aby nie ukrywać utraty danych.

## Własność stanu urządzenia

Zwykła edycja urządzenia może zmienić nazwę i kontrolowany status cyklu życia. `connectionStatus`, `firmwareVersion` oraz `provisioningStatus` są polami należącymi do urządzenia i nie są przyjmowane przez ogólny endpoint `PATCH /devices/:id`. Aktualizują je wyłącznie zweryfikowane komunikaty ingest, provisioning i wyniki jobów, co zapobiega rozbieżności pomiędzy UI, bazą oraz rzeczywistym STM32.

Nowe urządzenie wykryte przez kanał MQTT nie jest automatycznie przypisywane do administratora. Pozostaje w stanie `UNASSIGNED`, a administrator ma do niego dostęp wyłącznie z racji roli systemowej. Własność użytkownika powstaje po aktywacji poprawnym tokenem, sprawdzeniu numeru seryjnego i UID oraz odpowiedzi `ACKED` z STM32. Do tego czasu token zawiera rezerwację konta, co zapobiega równoległemu przejęciu. Błąd urządzenia zwalnia rezerwację. Po przypisaniu właściciel może zarządzać rolami po adresie e-mail istniejącego konta; nie wolno usunąć lub zdegradować ostatniego `OWNER`.

Przy wyłączonej publicznej rejestracji administrator tworzy konto pośrednio przez jednorazowe zaproszenie w widoku **Użytkownicy**. Token zaproszenia jest ważny 24 godziny, w bazie występuje tylko jako hash, a użytkownik sam wybiera hasło. Utworzenie kolejnego zaproszenia dla tego samego adresu unieważnia poprzednie. Dopiero po zakończeniu rejestracji adres e-mail może zostać użyty w przypisaniu urządzenia.

## Cykl życia urządzenia

- Factory reset jest operacją właściciela. Operator podaje dokładny hardware UID i jawnie potwierdza operację. STM32 utrwala żądanie, potwierdza je, czyści stan lokalny po restarcie i ponownie rozpoczyna Fleet Provisioning, jeżeli UID nadal znajduje się na allowliście.
- Standardowy decommissioning wymaga urządzenia online. Backend czeka na potwierdzenie trwałego lokalnego wipe, a dopiero później blokuje tożsamość allowlisty i aktywny certyfikat AWS IoT.
- `forceCloudOnly` służy wyłącznie utraconym lub nieosiągalnym urządzeniom. Natychmiast blokuje dostęp do chmury, ale nie może potwierdzić usunięcia lokalnych poświadczeń; wynik API i zdarzenie audytowe zachowują to rozróżnienie.
- Rotację oraz awaryjne wyłączenie claim certificate obsługuje `infra/aws/fleet-provisioning/claim-certificate-operations.ps1`. Skrypt nie odczytuje ani nie wypisuje klucza prywatnego.

## Odzyskiwanie sieci

Konfiguracja Device Shadow w schemacie 2 obsługuje DHCP i walidowane statyczne IPv4. Konfiguracja statyczna może włączyć awaryjny powrót do DHCP po kolejnych nieudanych połączeniach z AWS. Raporty schematu 1 pozostają akceptowane i są normalizowane do DHCP, co umożliwia etapowe wdrażanie aplikacji i firmware.

Status online nie opiera się wyłącznie na zapamiętanej fladze. API sprawdza świeżość `lastSeenAt`, a próg automatycznie uwzględnia raportowaną częstotliwość telemetrii i MQTT keepalive. Wiadomości status/heartbeat, telemetria i diagnostyka aktualizują kontakt urządzenia.

## Automatyczne utrzymanie certyfikatów urządzeń

Transakcyjna rotacja po stronie STM32 może być planowana przez API. Domyślnie pozostaje wyłączona, aby jej aktywacja była świadomą decyzją wdrożeniową:

```dotenv
CREDENTIAL_ROTATION_ENABLED=true
CREDENTIAL_ROTATION_AGE_DAYS=330
CREDENTIAL_RETIREMENT_ENABLED=true
CREDENTIAL_RETIREMENT_GRACE_MS=3600000
CREDENTIAL_MAINTENANCE_INTERVAL_MS=86400000
```

Kwalifikują się wyłącznie aktywne, połączone i w pełni provisionowane urządzenia ze stabilnymi poświadczeniami. Oczekująca komenda zapobiega duplikowaniu żądania. STM32 zachowuje poprzednią parę do czasu stabilnej walidacji MQTT nowego certyfikatu, a backend wycofuje poprzedni certyfikat dopiero po dodatkowym grace period. Błąd jednego urządzenia nie zatrzymuje obsługi pozostałych i jest ponawiany w kolejnym cyklu.
