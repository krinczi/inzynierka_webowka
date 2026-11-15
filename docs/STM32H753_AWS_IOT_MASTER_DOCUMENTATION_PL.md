# Projekt i implementacja zestawu funkcji oraz procedur dla zdalnego zarządzania i serwisu urządzenia IoT (STM32H753) z bezpieczną komunikacją z chmurą AWS

**Dokumentacja techniczna, projektowa, bezpieczeństwa i walidacji rozwiązania**

**Tytuł angielski:** Design and Implementation of a Set of Functions and Procedures for Remote Management and Service of an IoT Device (STM32H753) with Secure Communication to the AWS Cloud

**Autor:** Justyna Starszak<br>
**Stan rozwiązania:** implementacja referencyjna i środowisko laboratoryjne<br>
**Stan dokumentu:** 28 sierpnia 2026 r.<br>
**Wersja dokumentu:** 1.1<br>
**Punkt odniesienia aplikacji:** commit `26f738f`<br>
**Punkt odniesienia firmware:** commit `dfe97a8`

> Dokument odtwarza stan „as built”, czyli rzeczywiście zaimplementowany i zweryfikowany w kodzie oraz testach. Elementy wymagające dalszego utwardzenia produkcyjnego są oznaczone wprost; nie są przedstawiane jako funkcje ukończone.

<!-- PAGEBREAK -->

# Streszczenie

Przedmiotem pracy jest zaprojektowanie i implementacja kompletnego łańcucha zdalnego zarządzania urządzeniem IoT opartym na mikrokontrolerze STM32H753. Rozwiązanie obejmuje oprogramowanie wbudowane, komunikację z AWS IoT Core, automatyczne nadawanie urządzeniu indywidualnej tożsamości, aplikację serwerową i webową, trwałe zarządzanie konfiguracją, telemetrię, alarmy, diagnostykę, operacje serwisowe AWS IoT Jobs oraz bezpieczny mechanizm aktualizacji firmware z podpisem cyfrowym, ochroną przed cofnięciem wersji i automatycznym powrotem do poprzedniego obrazu.

Urządzenie komunikuje się z AWS przez Ethernet z wykorzystaniem TLS i wzajemnego uwierzytelniania certyfikatami X.509. Podczas pierwszego uruchomienia może skorzystać z AWS IoT Fleet Provisioning by Claim: wspólne, silnie ograniczone poświadczenie bootstrap służy wyłącznie do wygenerowania indywidualnego klucza i certyfikatu oraz rejestracji urządzenia po uprzedniej weryfikacji sprzętowego UID przez funkcję pre-provisioning hook i listę dopuszczonych urządzeń w DynamoDB. Następnie firmware zapisuje poświadczenia atomowo w dwóch slotach pamięci Flash i zestawia kolejne sesje już za pomocą certyfikatu unikalnego dla urządzenia.

Bieżąca konfiguracja jest synchronizowana przez nazwany AWS IoT Device Shadow `config`. Telemetria, alarmy, diagnostyka i wyniki komend wykorzystują rozdzielone tematy MQTT. Zdarzenia krytyczne są przechowywane w trwałym dzienniku i wysyłane z QoS 1, natomiast logi diagnostyczne podlegają limitowaniu. Tryb pełnej interakcji może zostać włączony na ograniczony czas, zwiększając częstotliwość telemetrii i diagnostyki bez trwałego podnoszenia kosztów transmisji.

Operacje serwisowe wykorzystują AWS IoT Jobs. Urządzenie pobiera artefakt przez HTTPS, weryfikuje rozmiar i SHA-256, a dla firmware także podpis ECDSA P-256 i metadane obrazu. Dedykowany bootloader obsługuje instalację obrazu z wykorzystaniem dwóch slotów, dziennika operacji, mechanizmu trial boot, potwierdzenia zdrowego startu, anti-rollback i automatycznego rollbacku. Aplikacja nie posiada prywatnego klucza podpisującego; przyjmuje wyłącznie wcześniej podpisane pakiety.

Wyniki testów potwierdzają działanie pełnej ścieżki: provisioning, TLS, MQTT, Device Shadow, utrzymanie konfiguracji po restarcie, telemetrię i zdarzenia, przerwanie i przywrócenie sieci, pobieranie pliku do Flash oraz podpisaną aktualizację OTA zakończoną stanem `HEALTHY/image_confirmed`. Warstwa aplikacyjna jest objęta testami jednostkowymi i integracyjnymi, testami przeglądarkowymi UI z mockowanym API, testami dostępności oraz izolowanym testem systemowym z rzeczywistym backendem i bazą danych. Firmware został przeniesiony na Mbed TLS 3.6.7 i FreeRTOS 11.3.0. Pozostałe ryzyka dotyczą przede wszystkim ochrony fizycznej i procesu produkcyjnego: option bytes, bezpiecznego przechowywania i rotacji kluczy, testów power-cut oraz operacyjnego monitorowania większej floty.

**Słowa kluczowe:** STM32H753, IoT, AWS IoT Core, MQTT, TLS, Fleet Provisioning, Device Shadow, AWS IoT Jobs, OTA, bootloader, ECDSA, anti-rollback, FreeRTOS, LwIP.

# Abstract

This work presents the design and implementation of an end-to-end remote management and service platform for an STM32H753-based IoT device. The solution combines embedded firmware, AWS IoT Core, automatic device identity provisioning, a server and web application, persistent configuration management, telemetry, alerts, diagnostics, AWS IoT Jobs, and a signed dual-slot firmware update mechanism with anti-rollback and automatic recovery.

The device communicates over Ethernet using TLS with mutual X.509 authentication. On first boot it can use AWS IoT Fleet Provisioning by Claim. A restricted bootstrap credential is used only to obtain a unique device key and certificate and to register the device after its hardware UID has been validated by an AWS pre-provisioning hook backed by an allowlist. The resulting credentials are stored atomically in dual Flash slots. Subsequent connections use the device-specific identity.

Configuration state is synchronized through the named `config` Device Shadow. MQTT topics remain responsible for telemetry, alerts, diagnostics and short-lived commands. Service operations are orchestrated with AWS IoT Jobs. Downloaded artifacts are transferred over verified HTTPS and checked for size and SHA-256 integrity. Firmware packages additionally contain signed metadata; the bootloader validates ECDSA P-256 signatures, installs the image through a resumable dual-slot process, enforces a monotonic version floor and rolls back after repeated unconfirmed boots.

Integration tests confirmed the complete provisioning, communication, configuration and OTA paths, including recovery after link loss and a successful version 5 update reaching `HEALTHY/image_confirmed`. The application is covered by unit and integration tests, browser UI tests with mocked API responses, accessibility checks and an isolated system test using the real backend and database. The firmware now uses Mbed TLS 3.6.7 and FreeRTOS 11.3.0. Remaining production work concerns physical readout protection, secure key custody and rotation, systematic power-failure testing, fleet-scale monitoring and operational governance rather than missing core management functions.

**Keywords:** STM32H753, IoT, AWS IoT Core, MQTT, TLS, Fleet Provisioning, Device Shadow, AWS IoT Jobs, OTA, bootloader, ECDSA, anti-rollback.

<!-- PAGEBREAK -->

# 1. Cel, zakres i sposób czytania dokumentu

## 1.1. Cel pracy

Celem pracy jest opracowanie zbioru funkcji i procedur pozwalających bezpiecznie uruchomić, zidentyfikować, skonfigurować, monitorować, diagnozować i serwisować urządzenie IoT z mikrokontrolerem STM32H753 za pośrednictwem AWS. Zakres obejmuje nie tylko samą łączność MQTT, lecz cały cykl życia urządzenia:

1. identyfikację sprzętu i bezpieczny bootstrap;
2. nadanie indywidualnych poświadczeń;
3. rejestrację w AWS IoT Core;
4. pracę bieżącą: status, telemetrię, alarmy i diagnostykę;
5. synchronizację konfiguracji;
6. sterowanie i czasowy tryb serwisowy;
7. operacje AWS IoT Jobs;
8. pobieranie i trwałe zapisywanie artefaktów;
9. weryfikację integralności i autentyczności firmware;
10. instalację, potwierdzenie zdrowego startu i rollback;
11. obserwowalność, kontrolę kosztów i procedury utrzymaniowe.

## 1.2. Granice systemu

System składa się z czterech zasadniczych warstw:

- **urządzenie STM32H753** — realizuje pomiary, lokalną trwałość, protokoły TLS/MQTT/HTTPS, obsługę konfiguracji, Jobs i OTA;
- **AWS** — zapewnia broker IoT Core, Device Shadow, Fleet Provisioning, Jobs, S3 oraz usługi pomocnicze procesu rejestracji;
- **backend i worker** — realizują API, autoryzację użytkowników, persystencję danych, publikowanie komend i konfiguracji, odbiór komunikatów oraz operacje AWS control plane;
- **aplikacja webowa** — udostępnia operatorowi widoki urządzeń, telemetrii, zdarzeń, diagnostyki, konfiguracji, provisioningu, Jobs i firmware.

Poza zakresem bieżącej implementacji pozostają między innymi produkcyjny proces fabryczny, sprzętowy secure element, zewnętrzny system HSM do podpisywania, masowa flota fizycznych urządzeń oraz formalna certyfikacja bezpieczeństwa.

## 1.3. Stan „as built” i oznaczenia

| Oznaczenie       | Znaczenie                                                                         |
| ---------------- | --------------------------------------------------------------------------------- |
| Zaimplementowane | Funkcja istnieje w kodzie i jest częścią bieżącej architektury.                   |
| Zweryfikowane    | Dla funkcji istnieje wynik testu lub log potwierdzający przejście pełnej ścieżki. |
| Częściowe        | Istnieje działający rdzeń, lecz pozostały jawnie wymienione elementy produkcyjne. |
| Dalsza praca     | Element rekomendowany, którego nie należy przedstawiać jako gotowy.               |

Dokument należy traktować równocześnie jako:

- materiał opisowy do pracy inżynierskiej;
- specyfikację interfejsów i zachowania;
- zapis decyzji architektonicznych;
- plan testów i matrycę dowodową;
- instrukcję uruchomienia środowiska;
- listę ryzyk i dalszych prac.

## 1.4. Najważniejszy wynik

Najważniejszym rezultatem jest działająca, rozdzielona odpowiedzialnościami ścieżka:

**first boot → identyfikacja UID → Fleet Provisioning → indywidualny certyfikat → TLS/mTLS → MQTT → konfiguracja/telemetria/komendy → AWS Job → HTTPS → weryfikacja podpisu → staging → bootloader → trial boot → potwierdzenie zdrowia albo rollback.**

# 2. Śledzenie wymagań APD

Poniższa macierz pokazuje, w jaki sposób zadania szczegółowe zostały odwzorowane na rozwiązanie. Status „spełnione” oznacza spełnienie zakresu pracy, a nie pełną certyfikację produkcyjną.

| Wymaganie APD                                      | Realizacja                                                                                     |    Status | Główne dowody       |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------: | ------------------- |
| Przegląd zdalnego zarządzania IoT                  | Porównanie AWS, Azure, ThingsBoard i Eclipse hawkBit                                           | Spełnione | Rozdział 3          |
| Integracja z AWS IoT Core                          | TLS/mTLS, MQTT, Shadow, Jobs i Fleet Provisioning                                              | Spełnione | Rozdziały 5–12      |
| TLS, uwierzytelnianie, aktualizacje                | Weryfikacja serwera, certyfikat urządzenia, podpisane OTA                                      | Spełnione | Rozdziały 7, 10, 12 |
| Analiza wymagań funkcjonalnych i niefunkcjonalnych | Macierze FR/NFR/SEC                                                                            | Spełnione | Rozdział 4          |
| Propozycja funkcjonalności i uzasadnienie          | Rozdział odpowiedzialności i decyzji                                                           | Spełnione | Rozdziały 5–6       |
| Model provisioning                                 | Automatyczny Fleet Provisioning by Claim oraz pozostawiony interfejs półautomatyczny aplikacji | Spełnione | Rozdział 8          |
| Secure bootstrap i rate limit                      | Ograniczona polityka claim, allowlista UID, timeouty, retry/backoff                            | Spełnione | Rozdział 8 i 16     |
| Flow first boot → AWS → gotowość                   | Maszyna stanów provisioningu i przełączenie na unikalny certyfikat                             | Spełnione | Rozdział 8          |
| Kanały alarmów, logów, telemetrii i konfiguracji   | Rozdzielone tematy MQTT i nazwany Shadow                                                       | Spełnione | Rozdział 9          |
| Alarmy, ostrzeżenia, krytyczne zdarzenia           | Typy/severity, trwały dziennik dla ważnych zdarzeń, QoS 1                                      | Spełnione | Rozdział 10         |
| Logi diagnostyczne z limitami                      | Nieblokujący logger, limity częstotliwości i rozmiaru                                          | Spełnione | Rozdział 10         |
| Telemetria i throttling                            | Konfigurowalny okres, tryb normalny i interakcji                                               | Spełnione | Rozdział 10         |
| Odbiór i walidacja konfiguracji                    | Device Shadow, walidacja zakresów, wersjonowanie                                               | Spełnione | Rozdział 9          |
| Trwałość konfiguracji po restarcie                 | Dual-slot Flash, generacja i CRC                                                               | Spełnione | Rozdział 9          |
| AWS Jobs                                           | StartNext, statusy, accepted/rejected, retry                                                   | Spełnione | Rozdział 11         |
| Pobranie pliku i zapis Flash                       | HTTPS downloader i staging                                                                     | Spełnione | Rozdział 11         |
| Integralność, rozmiar, retry                       | SHA-256, dokładny rozmiar, bounded retry                                                       | Spełnione | Rozdziały 11–12     |
| Tryb pełnej interakcji                             | Komendy start/stop/status, ograniczony czas, gęstsze raportowanie                              | Spełnione | Rozdział 10         |
| Analiza kosztów i optymalizacje                    | Model kosztowy, scenariusze i reguły ograniczania ruchu                                        | Spełnione | Rozdział 17         |
| Testy rozwiązania i zbieranie wyników              | Testy backendu, STM, integracyjne, Shadow, Jobs i OTA                                          | Spełnione | Rozdział 18         |
| Część opisowa i dalsze prace                       | Niniejszy dokument                                                                             | Spełnione | Całość              |

# 3. Przegląd literatury, rynku i wariantów rozwiązania

## 3.1. Zdalne zarządzanie jako problem cyklu życia

Zdalne zarządzanie urządzeniem IoT nie ogranicza się do wysyłania pomiarów. Dojrzały system musi odpowiedzieć co najmniej na następujące pytania:

- skąd wiadomo, z którym fizycznym urządzeniem odbywa się komunikacja;
- jak urządzenie uzyskuje pierwsze i kolejne poświadczenia;
- jak rozdzielić stan trwały od krótkotrwałych poleceń;
- co dzieje się przy utracie sieci, zasilania lub potwierdzenia;
- jak dostarczać duże artefakty bez przeciążania brokera;
- jak odróżnić integralność transportu od autentyczności firmware;
- jak urządzenie wraca do działania po nieudanej aktualizacji;
- jak ograniczyć koszty i zakres skutków przejęcia jednego klucza.

Literatura bezpieczeństwa IoT, w szczególności NIST IR 8259A, wskazuje podstawowe zdolności urządzenia: identyfikację, konfigurację, ochronę danych, kontrolę dostępu logicznego, bezpieczną aktualizację, świadomość stanu bezpieczeństwa i zabezpieczenie samego urządzenia. NIST SP 800-193 rozszerza ten model o ochronę, wykrywanie i odzyskiwanie firmware. Te zasady zostały przełożone na konkretne moduły projektu.

## 3.2. AWS IoT Core

AWS IoT Core został wybrany jako warstwa komunikacyjna i zarządcza, ponieważ w jednym ekosystemie łączy:

- broker MQTT z uwierzytelnianiem X.509;
- precyzyjne polityki IoT przypinane do certyfikatów;
- Device Shadow jako trwałą reprezentację pożądanego i raportowanego stanu;
- Fleet Provisioning jako mechanizm nadawania indywidualnych poświadczeń;
- AWS IoT Jobs jako kontrolowaną orkiestrację operacji długotrwałych;
- integrację z S3, IAM, Lambda i DynamoDB.

Device Shadow jest odpowiedni do konfiguracji, ponieważ stan `desired` istnieje niezależnie od chwilowej dostępności urządzenia. Po ponownym połączeniu urządzenie może pobrać pełny dokument i doprowadzić stan `reported` do zgodności. AWS IoT Jobs jest właściwy do operacji z cyklem życia, postępem, wynikiem i ponowieniami, takich jak pobranie obrazu firmware.

## 3.3. Microsoft Azure IoT

Azure IoT Hub oferuje analogiczne mechanizmy:

- device twins do trwałego stanu;
- direct methods i cloud-to-device messages do sterowania;
- automatyczne zarządzanie urządzeniami;
- Device Update for IoT Hub do aktualizacji.

Azure stanowi realną alternatywę, szczególnie gdy organizacja już korzysta z Entra ID, Azure Monitor i pozostałego ekosystemu Microsoft. Dla bieżącego projektu zmiana oznaczałaby jednak zastąpienie istniejących polityk X.509, Shadow, Jobs i Fleet Provisioning oraz przebudowę workerów i infrastruktury.

## 3.4. ThingsBoard

ThingsBoard udostępnia gotowy interfejs webowy, telemetrię, reguły, atrybuty urządzeń, alarmy i OTA. Jego zaletą jest możliwość samodzielnego hostowania oraz szybkie uzyskanie rozbudowanego panelu administracyjnego. W tym projekcie aplikacja webowa i backend są jednak świadomie częścią pracy, dlatego gotowa platforma ograniczałaby zakres własnej implementacji i wymagałaby dopasowania modelu bezpieczeństwa oraz provisioningu.

## 3.5. Eclipse hawkBit

Eclipse hawkBit specjalizuje się w zarządzaniu dystrybucją aktualizacji. Jest wartościowy jako backend OTA, ale nie zastępuje samodzielnie pełnej platformy telemetrii, konfiguracji, diagnostyki, provisioningu i kontroli dostępu. Mógłby zostać użyty jako komponent wyspecjalizowany, lecz AWS IoT Jobs lepiej współdziała z już wybranym AWS IoT Core.

## 3.6. Uzasadnienie architektury hybrydowej

Najbardziej logiczny podział dla tego projektu wykorzystuje trzy różne mechanizmy, ponieważ rozwiązują różne klasy problemów:

| Mechanizm          | Przeznaczenie                                                             | Dlaczego nie zastępuje pozostałych                                                |
| ------------------ | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Zwykłe tematy MQTT | Telemetria, alarmy, diagnostyka, krótkie komendy i wyniki                 | Nie przechowują automatycznie trwałego stanu ani cyklu życia operacji.            |
| Device Shadow      | Konfiguracja `desired/reported`, synchronizacja po offline, wersjonowanie | Nie jest przeznaczony do strumieni telemetrycznych ani przesyłania dużych plików. |
| AWS IoT Jobs       | Długotrwałe operacje serwisowe, status i retry                            | Jest zbyt ciężki dla każdego pomiaru i każdej krótkiej komendy.                   |

Zastosowanie wszystkich trzech nie jest nadmiarowością. Jest separacją odpowiedzialności zgodną z semantyką usług.

## 3.7. Podstawy standardów protokołów

MQTT definiuje różne poziomy gwarancji dostarczenia. QoS 0 oznacza wysłanie bez potwierdzenia „at most once”, a QoS 1 — co najmniej jednokrotne dostarczenie z pakietem PUBACK, co wymaga idempotencji odbiorcy. Projekt używa QoS 1 dla zdarzeń, których utrata jest niedopuszczalna, a QoS 0 dla okresowej telemetrii, którą zastąpi kolejna próbka.

TLS 1.2 chroni poufność i integralność transportu oraz umożliwia uwierzytelnienie obu stron. TLS nie dowodzi jednak samodzielnie, że pobrany obraz jest autoryzowanym firmware konkretnego producenta. Dlatego OTA wymaga niezależnego podpisu cyfrowego weryfikowanego przez bootloader.

# 4. Analiza wymagań

## 4.1. Wymagania funkcjonalne

| ID    | Wymaganie funkcjonalne                                  | Kryterium akceptacji                                                              |
| ----- | ------------------------------------------------------- | --------------------------------------------------------------------------------- |
| FR-01 | Urządzenie identyfikuje się stabilnym UID               | UID ma 24 znaki hex i jest taki sam po restartach.                                |
| FR-02 | Urządzenie uzyskuje adres sieciowy automatycznie        | DHCP przydziela adres, a utrata linku uruchamia procedurę odtworzenia.            |
| FR-03 | Urządzenie ustanawia TLS z AWS IoT Core                 | Walidacja CA i hostname kończy się bez flag błędów.                               |
| FR-04 | AWS uwierzytelnia urządzenie certyfikatem X.509         | MQTT CONNACK wskazuje zaakceptowane połączenie.                                   |
| FR-05 | Pierwszy start może nadać indywidualne poświadczenia    | Fleet Provisioning kończy się stanem `PROVISIONED`.                               |
| FR-06 | AWS zatwierdza UID przed rejestracją                    | Hook odrzuca UID nieobecny lub wyłączony w allowliście.                           |
| FR-07 | Poświadczenia przetrwają restart bez częściowego zapisu | Po restarcie wybierany jest najnowszy poprawny slot.                              |
| FR-08 | Urządzenie publikuje status i telemetrię                | Backend odbiera komunikaty przypisane do właściwego urządzenia.                   |
| FR-09 | Urządzenie wysyła alarmy i zdarzenia krytyczne          | Krytyczne zdarzenie oczekuje na PUBACK i jest odporne na restart.                 |
| FR-10 | Diagnostyka ma limity                                   | Nadmiar wiadomości jest agregowany, tłumiony lub odrzucany bez blokady taska.     |
| FR-11 | Operator ustawia konfigurację offline                   | `desired` pozostaje w Shadow do czasu połączenia urządzenia.                      |
| FR-12 | Firmware waliduje konfigurację                          | Niepoprawny zakres lub wersja nie zostaje zastosowana.                            |
| FR-13 | Konfiguracja jest raportowana                           | `reported` odzwierciedla faktycznie zastosowane wartości.                         |
| FR-14 | Konfiguracja przetrwa restart                           | Po restarcie wersja i wartości są identyczne z zatwierdzonym slotem.              |
| FR-15 | Urządzenie odbiera krótkie komendy                      | Wynik zawiera identyfikator korelacyjny i status.                                 |
| FR-16 | Tryb interakcji działa przez ograniczony czas           | Po wygaśnięciu powracają normalne interwały.                                      |
| FR-17 | Urządzenie pobiera następny AWS Job                     | Implementuje tematy `start-next`, `notify-next` i update.                         |
| FR-18 | Artefakt jest pobierany przez HTTPS                     | Certyfikat serwera i hostname są zweryfikowane.                                   |
| FR-19 | Artefakt jest sprawdzany przed zatwierdzeniem           | Rozmiar i SHA-256 muszą być zgodne.                                               |
| FR-20 | Firmware OTA jest uwierzytelniany                       | Bootloader akceptuje tylko poprawny podpis ECDSA.                                 |
| FR-21 | Aktualizacja jest odporna na przerwanie                 | Dziennik pozwala wznowić lub bezpiecznie wycofać operację.                        |
| FR-22 | Niedziałający obraz jest wycofywany                     | Brak potwierdzenia zdrowia po trzech próbach uruchamia rollback.                  |
| FR-23 | Nie można cofnąć wersji bez reguły bezpieczeństwa       | Monotoniczny licznik blokuje obraz poniżej zaakceptowanej wersji.                 |
| FR-24 | Aplikacja prezentuje stan floty                         | Widoki urządzeń, telemetrii, zdarzeń, diagnostyki, konfiguracji, Jobs i firmware. |
| FR-25 | Aplikacja stosuje role i uprawnienia per urządzenie     | Nieuprawniony użytkownik nie wykonuje operacji na urządzeniu.                     |

## 4.2. Wymagania niefunkcjonalne

| ID     | Kategoria             | Wymaganie                                                                                   |
| ------ | --------------------- | ------------------------------------------------------------------------------------------- |
| NFR-01 | Dostępność            | Utrata Ethernetu nie może wymagać ręcznego restartu; sesja ma zostać odtworzona.            |
| NFR-02 | Odporność             | Operacje sieciowe mają skończone timeouty, retry i backoff.                                 |
| NFR-03 | Spójność              | Zapisy poświadczeń, konfiguracji i metadanych OTA są atomowe.                               |
| NFR-04 | Wydajność             | Logger i stos sieciowy nie mogą zostać zablokowane przez nieograniczone oczekiwanie.        |
| NFR-05 | Pamięć                | Bufory mają statyczne, jawne limity; za duży komunikat jest odrzucany kontrolowanie.        |
| NFR-06 | Skalowalność          | Tożsamość, tematy i polityki są wyprowadzane z Thing/UID, a nie jednego stałego urządzenia. |
| NFR-07 | Utrzymywalność        | Moduły rozdzielają sieć, TLS, MQTT, provisioning, konfigurację, Jobs, OTA i pomiary.        |
| NFR-08 | Obserwowalność        | Stany krytyczne są widoczne w logach i raportach chmurowych.                                |
| NFR-09 | Koszt                 | Częstotliwość telemetrii, diagnostyki i interakcji jest konfigurowalna i limitowana.        |
| NFR-10 | Testowalność          | Każda główna ścieżka posiada kryterium testu i możliwy do zebrania dowód.                   |
| NFR-11 | Przenośność aplikacji | Konfiguracja środowiska jest dostarczana przez zmienne, bez wpisywania sekretów do kodu.    |
| NFR-12 | Audytowalność         | Komendy, zmiany konfiguracji, Jobs i firmware mają identyfikatory oraz historię.            |

<!-- PAGEBREAK -->

## 4.3. Wymagania bezpieczeństwa

| ID     | Wymaganie bezpieczeństwa           | Kontrola                                                                            |
| ------ | ---------------------------------- | ----------------------------------------------------------------------------------- |
| SEC-01 | Poufność i integralność transmisji | TLS dla MQTT oraz HTTPS.                                                            |
| SEC-02 | Uwierzytelnienie serwera           | Zaufany CA, weryfikacja łańcucha i nazwy hosta.                                     |
| SEC-03 | Uwierzytelnienie urządzenia        | Indywidualny certyfikat X.509 i prywatny klucz.                                     |
| SEC-04 | Minimalne uprawnienia              | Polityki IoT ograniczone do własnego Thing, Shadow i Jobs.                          |
| SEC-05 | Ograniczenie claim                 | Claim pozwala tylko na operacje Fleet Provisioning i określony prefiks klienta.     |
| SEC-06 | Kontrola pochodzenia urządzenia    | Allowlista sprzętowego UID i pre-provisioning hook.                                 |
| SEC-07 | Ochrona przed brute force i pętlą  | Timeouty, maksymalna liczba prób i backoff.                                         |
| SEC-08 | Atomowość poświadczeń              | Dual-slot, generacja, CRC i marker zatwierdzenia.                                   |
| SEC-09 | Autentyczność firmware             | Podpis ECDSA P-256 sprawdzany przed instalacją i przez bootloader.                  |
| SEC-10 | Integralność firmware              | SHA-256 payloadu oraz CRC metadanych.                                               |
| SEC-11 | Ochrona przed downgrade            | Monotoniczny anti-rollback floor.                                                   |
| SEC-12 | Odzyskiwanie po awarii             | Trial boot i automatyczny rollback.                                                 |
| SEC-13 | Ochrona panelu                     | Argon2, JWT, bezpieczne ciasteczka w produkcji, role systemowe i per urządzenie.    |
| SEC-14 | Oddzielenie klucza podpisującego   | Aplikacja przyjmuje podpisany pakiet, nie podpisuje go.                             |
| SEC-15 | Bezpieczny czas                    | RTC i SNTP; TLS nie jest uruchamiany bez wiarygodnego czasu przy pierwszym starcie. |
| SEC-16 | Reakcja na zawieszenie             | IWDG i nadzorowane heartbeat tasków.                                                |

## 4.4. Założenia i ograniczenia

1. Urządzenie ma działające połączenie Ethernet i dostęp do DNS/NTP/AWS.
2. W obrazie fabrycznym istnieje aktywne, ograniczone poświadczenie claim oraz zaufany root CA. Prywatna część claim nadal jest wspólnym sekretem floty i wymaga procesu rotacji.
3. UID STM32 służy jako stabilny identyfikator sprzętu, ale bez dodatkowego secure elementu nie jest kryptograficznym dowodem niepodrabialności.
4. Środowisko laboratoryjne wykorzystuje pojedyncze fizyczne urządzenie; mechanizmy zostały zaprojektowane parametrycznie, lecz skala floty wymaga osobnych testów.
5. Telemetria temperatury i napięcia korzysta z rzeczywistych kanałów wewnętrznych ADC. Zewnętrzne pomiary prądu, wilgotności i siły sygnału wymagają docelowych czujników/sterowników i są raportowane jako niedostępne, jeżeli sterownik nie istnieje.

# 5. Architektura rozwiązania

## 5.1. Widok kontekstowy

```text
┌──────────────────────┐       HTTPS / Socket.IO       ┌────────────────────────┐
│  Operator / browser  │◄─────────────────────────────►│ Vue 3 application      │
└──────────────────────┘                               └───────────┬────────────┘
                                                                  │ REST
                                                                  ▼
┌──────────────────────┐     internal HTTP ingest      ┌────────────────────────┐
│ MQTT worker          │──────────────────────────────►│ NestJS API             │
│ subscriptions + map  │                               │ auth, domain services  │
└───────────▲──────────┘                               └───────────┬────────────┘
            │ MQTT/TLS                                             │ Prisma
            │                                                      ▼
┌───────────┴──────────┐                               ┌────────────────────────┐
│ AWS IoT Core         │                               │ PostgreSQL             │
│ broker/shadow/jobs   │                               │ operational history    │
└───────────▲──────────┘                               └────────────────────────┘
            │ MQTT/TLS + HTTPS
            │
┌───────────┴──────────────────────────────────────────────────────────────────┐
│ STM32H753: Ethernet + LwIP + FreeRTOS + mbedTLS + MQTT + Flash + bootloader │
└──────────────────────────────────────────────────────────────────────────────┘
```

![Architektura logiczna rozwiązania: urządzenie, AWS, worker, API, baza i aplikacja](assets/diagram_architecture.png)

AWS IoT Core jest źródłem prawdy dla bieżącego kanału komunikacji i stanu Shadow, natomiast PostgreSQL jest źródłem prawdy dla historii aplikacyjnej, użytkowników, uprawnień, zdarzeń, zarejestrowanych artefaktów i lokalnego widoku Jobs. Te dwa magazyny nie powinny być utożsamiane:

- **Shadow** rozwiązuje synchronizację konfiguracji urządzenia także podczas offline;
- **PostgreSQL** rozwiązuje zapytania historyczne, audyt i logikę aplikacji;
- **Flash STM32** przechowuje ostatni zatwierdzony stan potrzebny do autonomicznego startu.

## 5.2. Warstwy firmware

| Warstwa                   | Odpowiedzialność                                        | Przykładowe moduły                                         |
| ------------------------- | ------------------------------------------------------- | ---------------------------------------------------------- |
| Platforma sprzętowa       | zegary, GPIO, UART, ADC, RTC, RNG, watchdog, Flash      | `main.c`, HAL, pliki przerwań                              |
| System operacyjny         | taski, kolejki, semafory, opóźnienia i supervision      | FreeRTOS/CMSIS-RTOS                                        |
| Sieć                      | sterownik Ethernet, deskryptory DMA, DHCP, DNS, sockets | `ethernetif.c`, LwIP                                       |
| Bezpieczeństwo transportu | kontekst TLS, CA, certyfikat, klucz, RNG                | `tls_client.c`, mbedTLS                                    |
| Protokół IoT              | MQTT connect/subscribe/publish/PUBACK                   | `tls_client.c`, `mqtt_topics.c`                            |
| Tożsamość                 | UID, Thing name, client ID, MAC                         | `device_identity.c`                                        |
| Provisioning              | Fleet Provisioning i credential store                   | `fleet_provisioning.c`, `credential_store.c`               |
| Stan urządzenia           | konfiguracja, Shadow, persistence                       | `device_config.c`, `mqtt_topics.c`                         |
| Dane eksploatacyjne       | sensors, telemetry, events, diagnostics                 | `sensor_manager.c`, `iot_events.c`, `debug_logger.c`       |
| Serwis                    | AWS Jobs, HTTPS, staging                                | `aws_jobs.c`, `https_downloader.c`, `flash_staging.c`      |
| OTA                       | format obrazu, autentyczność, kontrola i potwierdzenie  | `ota_image.c`, `firmware_authenticity.c`, `ota_manager.c`  |
| Bootloader                | walidacja, swap, trial boot, rollback                   | katalog `Bootloader`                                       |
| Hardening                 | czas, MPU, IWDG, postura bezpieczeństwa                 | `system_time.c`, `system_watchdog.c`, `security_posture.c` |

## 5.3. Warstwy aplikacji

| Komponent          | Odpowiedzialność                                                            |
| ------------------ | --------------------------------------------------------------------------- |
| Vue 3 / Pinia      | nawigacja, formularze, widoki, stan sesji i prezentacja danych              |
| NestJS controllers | publiczny kontrakt HTTP, walidacja DTO i autoryzacja                        |
| NestJS services    | logika domenowa urządzeń, konfiguracji, Jobs, firmware i diagnostyki        |
| MQTT worker        | połączenie z AWS IoT, subskrypcje wildcard, normalizacja i ingest           |
| Socket.IO          | przekazanie aktualizacji do aktywnych klientów bez odpytywania              |
| Prisma             | bezpieczny dostęp do relacyjnego modelu danych                              |
| PostgreSQL         | użytkownicy, urządzenia, telemetria, historia konfiguracji, Jobs i firmware |
| AWS SDK            | S3, IoT Jobs i operacje control plane wykonywane przez backend              |

## 5.4. Separacja data plane i control plane

W systemie występują dwie klasy komunikacji:

- **data plane** — MQTT/TLS, czyli telemetria, alarmy, diagnostyka, komendy, Shadow i odpowiedzi Jobs;
- **control plane** — AWS SDK/IAM, czyli zapis pakietu do S3, utworzenie AWS Job, opis wykonania i kontrola zasobów.

Worker MQTT używa certyfikatu klienta IoT, natomiast operacje AWS SDK powinny używać lokalnego profilu lub roli IAM z minimalnym zakresem. Poświadczeń tych nie wolno zamieniać ani współdzielić. Certyfikat MQTT nie jest zamiennikiem uprawnień `s3:PutObject` lub `iot:CreateJob`, a klucze IAM nie powinny być wgrywane do STM.

## 5.5. Kluczowe decyzje architektoniczne

### Decyzja A — nazwany Shadow dla konfiguracji

Konfiguracja otrzymała nazwany Shadow `config`, aby:

- oddzielić ją od ewentualnego klasycznego Shadow innych funkcji;
- umożliwić zapis desired, gdy urządzenie jest offline;
- otrzymać delta, dokumenty i wersjonowanie;
- uniknąć utrzymywania własnego brokera trwałego stanu.

### Decyzja B — MQTT dla danych bieżących

Telemetria i diagnostyka pozostają na zwykłych tematach, ponieważ są strumieniem zdarzeń, nie stanem do uzgadniania. Komendy mają krótki czas ważności i wynik korelowany identyfikatorem.

### Decyzja C — Jobs dla operacji serwisowych

Job niesie identyfikator, status, wersję wykonania, szczegóły postępu i wynik. Dzięki temu długotrwałe pobieranie nie jest traktowane jak pojedyncza, anonimowa wiadomość MQTT.

### Decyzja D — podpis firmware niezależny od HTTPS

HTTPS chroni transmisję z aktualnym serwerem, lecz nie zapewnia trwałego łańcucha zaufania do autora obrazu. Podpis ECDSA jest sprawdzany także po zapisaniu pliku i ponownie przez bootloader, dlatego bezpieczeństwo obrazu nie zależy wyłącznie od presigned URL.

### Decyzja E — aplikacja nie podpisuje

Backend przyjmuje pakiet już podpisany i weryfikuje jego metadane. Prywatny klucz podpisujący nie jest przechowywany w `.env`, bazie danych, przeglądarce ani procesie API. Docelowo podpis powinien być realizowany w izolowanym CI/HSM.

# 6. Identyfikacja urządzenia i model danych wykonawczych

## 6.1. Sprzętowy UID

STM32H753 udostępnia unikatowy identyfikator układu. Firmware normalizuje go do 24 znaków szesnastkowych i wykorzystuje do:

- sprawdzenia allowlisty podczas provisioningu;
- atrybutów Thing: `hardwareUid` i `serialNumber`;
- wyprowadzenia domyślnej nazwy Thing;
- utworzenia stabilnego, lokalnie administrowanego adresu MAC;
- korelacji logów i operacji serwisowych.

UID nie jest sekretem. Jego rolą jest stabilna identyfikacja. Bezpieczne zatwierdzenie rejestracji wynika z połączenia: claim credential + TLS + pre-provisioning hook + allowlista + polityka najmniejszych uprawnień.

## 6.2. Thing name i client ID

Domyślny model nazwy:

```text
thingName = DeviceClientIdPrefix + identyfikator urządzenia
clientId  = thingName
```

W środowisku testowym wykorzystywano Thing `stm32h753zi-dev-01`. Kod jest jednak oparty o runtime identity, a nie o wpisanie jednej nazwy we wszystkich tematach. Polityka urządzenia wymaga, by certyfikat był przypięty do Thing i by client ID był zgodny z nazwą Thing.

## 6.3. Adres MAC

Adres MAC jest deterministycznie wyprowadzany z UID i ma ustawiony bit lokalnej administracji. Zapobiega to kolizji wynikającej z używania jednego, zaszytego adresu przez wszystkie płytki laboratoryjne. Nie zastępuje to fabrycznie przydzielonego OUI w produkcie komercyjnym, ale jest właściwe dla środowiska badawczego.

## 6.4. Encje aplikacji

Model Prisma zawiera co najmniej:

- `User` — konto i rola systemowa;
- `Device` — identyfikatory, Thing, UID, stan połączenia, stan provisioningu i konfiguracji;
- `DeviceAssignment` — rola użytkownika wobec konkretnego urządzenia;
- `Telemetry` — próbki czasowe;
- `Event` — alarmy i ich potwierdzenia;
- `DiagnosticLog` — wpisy diagnostyczne;
- `Command` — polecenia i ich wyniki;
- `ConfigurationHistory` — żądane i raportowane wersje konfiguracji;
- `ProvisioningToken` — wspierany interfejs półautomatyczny/legacy;
- `Job` i `JobHistory` — lokalny i AWS-owy cykl operacji;
- `Firmware` — zweryfikowany pakiet, wersja, hash, fingerprint podpisu i lokalizacja.

PostgreSQL został wybrany zamiast MongoDB, ponieważ bieżący model jest relacyjny: użytkownicy mają przypisania do urządzeń, Jobs wskazują firmware, historia ma jednoznaczne klucze i unikalne wersje, a transakcje są ważne dla audytu.

# 7. Sieć, TLS i MQTT

## 7.1. Inicjalizacja Ethernetu

Typowy start sieci przebiega następująco:

1. inicjalizacja GPIO, UART, RTOS i LwIP;
2. oczekiwanie na fizyczny link Ethernet;
3. uruchomienie DHCP;
4. uzyskanie adresu, maski, bramy i DNS;
5. weryfikacja gotowości interfejsu;
6. synchronizacja czasu, jeżeli nie istnieje wiarygodny RTC holdover;
7. rozwiązanie DNS endpointu AWS;
8. połączenie TCP i handshake TLS;
9. MQTT CONNECT i subskrypcje.

DHCP ma skończony timeout, a brak linku nie blokuje bezterminowo usług lokalnych. Po odzyskaniu linku firmware odtwarza konfigurację sieci i sesję chmurową. Logi testowe potwierdziły przejście `link DOWN → waiting → link UP → DHCP → TLS → MQTT`.

## 7.2. Ochrona przed blokadą stosu

Sterownik Ethernetu ma ograniczony całkowity czas oczekiwania na dostępny deskryptor TX. Timeout nie jest ignorowany i nie prowadzi do bezterminowego ponawiania w `tcpip_thread`. Jest to istotne, ponieważ zablokowanie tego wątku zatrzymałoby jednocześnie LwIP, TLS i MQTT.

Operacje Flash wymagające dłuższego czasu są rozdzielone od krytycznej obsługi sieci. HTTPS jest zaimplementowany jako nieblokująca maszyna stanów. Operacje DNS/TCP/TLS mają jawne limity i oddają czas procesora między próbami.

## 7.3. Synchronizacja czasu

Walidacja certyfikatów X.509 zależy od czasu. System wykorzystuje:

- RTC z preferowanym źródłem LSE i awaryjnym LSI;
- stan `RTC_HOLDOVER`, gdy czas został zachowany po restarcie;
- SNTP/NTP z trzema serwerami;
- sprawdzenie nonce, stratum, leap indicator i rozsądnego zakresu daty;
- blokadę normalnego TLS podczas pierwszego startu, jeśli czas jest niewiarygodny.

Nie stosuje się już zaszytej daty bazowej dodanej do uptime. Timestampy logów, certyfikaty i historia audytowa nie cofają się arbitralnie po każdym restarcie.

## 7.4. TLS i wzajemne uwierzytelnianie

Połączenie do AWS IoT Core używa portu 8883. Handshake obejmuje:

- inicjalizację kontekstu mbedTLS;
- entropy/RNG z wykorzystaniem sprzętowego generatora;
- załadowanie zaufanego CA;
- wybór źródła poświadczeń: claim przy provisioningu albo unikalny certyfikat po rejestracji;
- ustawienie hostname endpointu;
- weryfikację certyfikatu serwera i łańcucha;
- przesłanie certyfikatu klienta i dowodu posiadania prywatnego klucza.

Sukces wymaga `verify_flags == 0`. Sama informacja „TCP connected” nie potwierdza bezpiecznej sesji. Kryterium testowe to pełne `HANDSHAKE OK`, prawidłowa weryfikacja certyfikatu oraz MQTT CONNACK.

## 7.5. Klient MQTT

Klient realizuje:

- CONNECT z runtime client ID;
- SUBSCRIBE i walidację SUBACK;
- PUBLISH QoS 0 i QoS 1;
- śledzenie packet ID;
- PUBACK dla zdarzeń krytycznych;
- keepalive i obsługę utraty sesji;
- ponowne połączenie z backoff;
- limit rozmiaru pakietu RX;
- routing odebranych tematów do Shadow, komend i Jobs.

Wysoki poziom logowania protokołu jest przydatny w laboratorium, ale profil produkcyjny powinien ograniczać szczegółowe stany handshake i cykliczne `TASK: alive`.

## 7.6. Semantyka QoS

| Klasa danych                 |                      QoS | Uzasadnienie                                                      |
| ---------------------------- | -----------------------: | ----------------------------------------------------------------- |
| Telemetria okresowa          |                        0 | Kolejna próbka zastępuje utraconą; niższy koszt i pamięć.         |
| Status okresowy              |                        0 | Stan jest odświeżany.                                             |
| Diagnostyka niskiego poziomu |                        0 | Dopuszczalna kontrolowana utrata.                                 |
| Alarm/critical               |                        1 | Wymagane potwierdzenie; odbiorca musi obsługiwać duplikaty.       |
| Wynik komendy                | zależnie od krytyczności | Korelacja po `commandId`; operacje ważne mogą użyć QoS 1.         |
| Shadow i Jobs                |         zgodnie z usługą | Własna semantyka tematów reserved i odpowiedzi accepted/rejected. |

# 8. Automatyczny Fleet Provisioning

## 8.1. Cel

Pełny automatyczny provisioning oznacza, że nowa płytka z obrazem fabrycznym nie wymaga ręcznego tworzenia jej certyfikatu i wpisywania go do pliku nagłówkowego. Urządzenie samodzielnie:

1. odczytuje UID;
2. łączy się po TLS z użyciem claim certificate;
3. żąda utworzenia klucza i certyfikatu;
4. zapisuje je tymczasowo w bezpiecznym stanie;
5. wywołuje `RegisterThing` z UID i nazwą;
6. przechodzi hook weryfikacyjny;
7. zatwierdza poświadczenia;
8. rozłącza sesję bootstrap;
9. łączy się ponownie indywidualnym certyfikatem.

## 8.2. Komponenty AWS

| Komponent               | Rola                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------- |
| Claim certificate       | Wspólne poświadczenie bootstrap, ograniczone wyłącznie do tematów provisioningu.       |
| Claim IoT policy        | Zezwala na CreateKeysAndCertificate i RegisterThing oraz ogranicza client ID.          |
| Provisioning template   | Definiuje Thing, atrybuty, przypięcie certyfikatu i politykę urządzenia.               |
| Registration role       | Pozwala usłudze IoT wykonać zasoby z template.                                         |
| Pre-provisioning Lambda | Zatwierdza parametry rejestracji.                                                      |
| DynamoDB allowlist      | Przechowuje dopuszczone UID, flagę enabled i oczekiwaną nazwę Thing.                   |
| Device IoT policy       | Daje indywidualnemu certyfikatowi wyłącznie dostęp do własnych tematów, Shadow i Jobs. |

## 8.3. Sekwencja

```text
STM                  AWS IoT              Hook/Lambda          DynamoDB
 │-- TLS claim -------->│                       │                   │
 │-- CreateKeysAndCert->│                       │                   │
 │<-- cert/key/token ---│                       │                   │
 │-- atomic PENDING ----│                       │                   │
 │-- RegisterThing UID->│-- validate request -->│-- GetItem UID --->│
 │                      │                       │<-- enabled/name ---│
 │                      │<-- allow/deny --------│                   │
 │<-- accepted + Thing -│                       │                   │
 │-- commit PROVISIONED │                       │                   │
 │-- disconnect claim --│                       │                   │
 │-- TLS unique cert -->│                       │                   │
 │<-- MQTT accepted ----│                       │                   │
```

![Sekwencja automatycznego AWS IoT Fleet Provisioning](assets/diagram_provisioning.png)

## 8.4. Kontrola UID

Hook sprawdza:

- format UID: dokładnie 24 znaki hex;
- obecność rekordu w tabeli;
- `enabled == true`;
- zgodność `serialNumber == hardwareUid`;
- zgodność żądanej nazwy Thing;
- wymagany prefiks client ID/Thing;
- brak prób nadania dowolnych, nieprzewidzianych parametrów.

Sam wpis do DynamoDB jest decyzją administracyjną „to fizyczne urządzenie wolno zarejestrować”. Po pomyślnym provisioningu rekord może służyć także do audytu i wyłączenia przyszłych prób.

## 8.5. Atomowy magazyn poświadczeń

„Atomowy zapis” oznacza, że zanik zasilania w dowolnym momencie nie pozostawia systemu z rekordem uznanym za poprawny, ale zawierającym tylko część klucza lub certyfikatu. Mechanizm wykorzystuje dwa sloty:

1. wybiera slot nieaktywny;
2. kasuje i zapisuje pełny rekord;
3. zapisuje metadane długości i generacji;
4. oblicza CRC;
5. wykonuje odczyt kontrolny;
6. marker ważności zapisuje jako ostatni;
7. przy starcie wybiera najnowszy slot o poprawnej strukturze i CRC.

Stan `PENDING_REGISTRATION` pozwala dokończyć przerwaną rejestrację bez niekontrolowanego generowania kolejnych certyfikatów. Token własności po pomyślnym `RegisterThing` nie jest potrzebny w normalnej pracy i zostaje usunięty.

## 8.6. Timeouty, retry i ochrona przed pętlą

Operacje provisioningu mają timeout około 30 sekund, maksymalnie pięć prób i narastający backoff. Zapobiega to:

- ciągłemu generowaniu certyfikatów przy błędzie;
- nadmiernym kosztom i ruchowi;
- wyczerpaniu pamięci;
- aktywnemu brute force wobec hooka;
- blokowaniu normalnych usług lokalnych bez końca.

Rate limit po stronie urządzenia powinien być uzupełniony alarmami AWS i monitoringiem użycia claim. W produkcji claim należy rotować, unieważniać po incydencie i ograniczać zasięg serii produkcyjnej.

## 8.7. Przejście na unikalny certyfikat

Po pomyślnej rejestracji log startowy wskazuje:

```text
PROVISIONING: state=PROVISIONED
FLEET: credentialStore=PROVISIONED automatic=ready
TLS: credential source=unique fleet certificate
```

Weryfikacja po stronie AWS powinna pokazać, że do Thing przypięty jest certyfikat indywidualny z polityką urządzenia, a claim certificate nie jest przypięty do Thing i posiada jedynie claim policy.

## 8.8. Model zagrożeń provisioningu

| Zagrożenie                   | Kontrola bieżąca                                  | Pozostałe ryzyko                                                                        |
| ---------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Kradzież claim z obrazu      | Minimalna policy, hook i allowlista UID           | Wspólny sekret nadal zwiększa blast radius; potrzebna rotacja/serie lub secure element. |
| Podszycie się UID            | TLS claim + allowlista + zgodność parametrów      | UID nie jest tajny; silniejszy wariant wymaga fabrycznego indywidualnego klucza.        |
| Replay RegisterThing         | Ownership token, ograniczony czas i semantyka AWS | Monitoring nietypowych prób nadal potrzebny.                                            |
| Zanik zasilania przy zapisie | Dual-slot i marker zatwierdzenia                  | Konieczne testy fault injection na wielu momentach.                                     |
| Nadmierne próby              | Maksymalna liczba prób i backoff                  | Dodatkowy rate limit/WAF nie dotyczy bezpośrednio MQTT; monitorować metryki IoT/Lambda. |
| Zbyt szeroka policy          | Warunki Thing/client i własne zasoby              | Polityki trzeba automatycznie audytować po każdej zmianie.                              |

# 9. Model tematów i Device Shadow

## 9.1. Przestrzeń tematów aplikacyjnych

Podstawowy prefiks:

```text
iot/{environment}/devices/{thingName}/...
```

W środowisku rozwojowym:

```text
iot/v1/dev/devices/stm32h753zi-dev-01/...
```

| Sufiks        | Kierunek                     | Treść                                                    |
| ------------- | ---------------------------- | -------------------------------------------------------- |
| `status`      | STM → AWS                    | gotowość, wersja, stan provisioningu, połączenie, health |
| `telemetry`   | STM → AWS                    | próbki pomiarowe i maska dostępności                     |
| `alerts`      | STM → AWS                    | ostrzeżenia, alarmy i krytyczne zdarzenia                |
| `diagnostics` | STM → AWS                    | limitowane informacje serwisowe                          |
| `cmd`         | aplikacja → STM              | krótkotrwałe polecenia z `commandId`                     |
| `cmd/result`  | STM → aplikacja              | wynik polecenia i korelacja                              |
| `jobs/result` | opcjonalny kanał aplikacyjny | znormalizowany wynik operacji serwisowej                 |

Worker subskrybuje wzorce z `+`, wyodrębnia Thing name i przekazuje znormalizowany komunikat do wewnętrznego endpointu ingest API.

## 9.2. Tematy zarezerwowane

Konfiguracja korzysta z named Shadow:

```text
$aws/things/{thingName}/shadow/name/config/get
$aws/things/{thingName}/shadow/name/config/get/accepted
$aws/things/{thingName}/shadow/name/config/get/rejected
$aws/things/{thingName}/shadow/name/config/update
$aws/things/{thingName}/shadow/name/config/update/accepted
$aws/things/{thingName}/shadow/name/config/update/rejected
$aws/things/{thingName}/shadow/name/config/update/delta
$aws/things/{thingName}/shadow/name/config/update/documents
```

AWS Jobs korzysta z:

```text
$aws/things/{thingName}/jobs/notify-next
$aws/things/{thingName}/jobs/start-next
$aws/things/{thingName}/jobs/start-next/accepted
$aws/things/{thingName}/jobs/start-next/rejected
$aws/things/{thingName}/jobs/{jobId}/update
$aws/things/{thingName}/jobs/{jobId}/update/accepted
$aws/things/{thingName}/jobs/{jobId}/update/rejected
```

## 9.3. Dlaczego Shadow zastępuje dawny topic `config/desired`

Wcześniejszy własny topic konfiguracji działał podczas aktywnej sesji, ale wymagał ręcznego retained message, wersjonowania i obsługi konfliktów. Named Shadow dostarcza te mechanizmy jako usługę:

- zapis desired przy urządzeniu offline;
- delta między desired i reported;
- dokument poprzedni/bieżący;
- numer wersji;
- accepted/rejected;
- pobranie pełnego stanu po restarcie.

Zwykły topic może pozostać jako adapter kompatybilności w aplikacji, lecz urządzenie powinno opierać synchronizację konfiguracji na Shadow.

## 9.4. Model konfiguracji

Przykładowy dokument logiczny:

```json
{
  "schemaVersion": 1,
  "configVersion": 4,
  "telemetryIntervalSec": 60,
  "keepAliveSec": 60,
  "logLevel": "INFO",
  "maxMessageBytes": 1024,
  "allowRollback": false,
  "metrics": {
    "temperature": true,
    "voltage": true,
    "current": false,
    "signal": false,
    "humidity": false
  }
}
```

Shadow przechowuje ten model w `state.desired`, a urządzenie publikuje do `state.reported` wyłącznie wartości rzeczywiście przyjęte.

## 9.5. Walidacja

| Pole                   | Reguła                                                       |
| ---------------------- | ------------------------------------------------------------ |
| `schemaVersion`        | obsługiwana wersja protokołu; nieznana wersja jest odrzucana |
| `configVersion`        | liczba monotoniczna używana do idempotencji                  |
| `telemetryIntervalSec` | 5–3600 s                                                     |
| `keepAliveSec`         | 15–900 s                                                     |
| `logLevel`             | `ERROR`, `WARN`, `INFO`, `DEBUG`, `TRACE`                    |
| `maxMessageBytes`      | 64–4096 bajtów, dodatkowo ograniczone buforem firmware       |
| `allowRollback`        | wartość logiczna, nie tekst                                  |
| `metrics.*`            | jawne booleany dla wspieranych metryk                        |

Walidacja ma dwa etapy:

1. składnia JSON, typy i limity;
2. semantyka: obsługiwana wersja, zależności pól i monotoniczność.

Niepoprawny dokument nie zmienia aktywnej konfiguracji. Odrzucenie powinno być widoczne w diagnostyce i historii aplikacji bez publikowania sekretów czy pełnych, potencjalnie niebezpiecznych payloadów.

## 9.6. Synchronizacja po restarcie i offline

1. Firmware ładuje najnowszy poprawny slot Flash i może rozpocząć pracę lokalną.
2. Po MQTT subskrybuje odpowiedzi Shadow i publikuje `get`.
3. Odbiera pełny dokument.
4. Porównuje wersję z lokalną.
5. Stosuje nowszy, poprawny desired.
6. Zapisuje go atomowo.
7. Publikuje reported.
8. Worker odbiera `update/documents` i aktualizuje widok aplikacji.

Jeśli operator zmieni konfigurację podczas offline, desired czeka w AWS. Po powrocie urządzenie synchronizuje się bez potrzeby ponawiania formularza.

## 9.7. Trwałość konfiguracji

Konfiguracja zajmuje dwa sektory w Banku 2. Każdy rekord zawiera:

- magic i wersję formatu;
- numer generacji;
- długość;
- dane konfiguracji;
- CRC;
- marker zatwierdzenia.

Wpis jest copy-on-write do slotu nieaktywnego. Dopiero po pełnym zapisie i weryfikacji staje się aktywny. Restart między dowolnymi krokami pozostawia poprzedni rekord możliwy do odtworzenia.

# 10. Telemetria, alarmy, diagnostyka i tryb interakcji

## 10.1. Telemetria

Telemetry payload powinien zawierać co najmniej:

```json
{
  "deviceId": "stm32h753zi-dev-01",
  "schemaVersion": 1,
  "configVersion": 4,
  "timestamp": "2026-07-30T12:00:00Z",
  "uptimeMs": 123456,
  "temperatureC": 35.0,
  "voltageV": 3.319,
  "validityMask": 3
}
```

Temperatura rdzenia i napięcie zasilania są pobierane przez ADC3 z kanałów wewnętrznych temperatury i VREFINT. Pomiar zawiera inicjalizację, czas stabilizacji, kalibrację/przeliczenie i flagę poprawności. Prąd, wilgotność i siła sygnału nie są sztucznie generowane; moduł udostępnia weak hooks dla docelowych sterowników i oznacza metrykę jako niedostępną, gdy sterownik nie zwróci poprawnej wartości.

Taka strategia jest lepsza od wpisania stałych `3.30`, `0.12` czy `100`, ponieważ odbiorca może odróżnić brak sensora od rzeczywistego pomiaru.

## 10.2. Częstotliwość i throttling

Okres normalny jest konfigurowany przez Shadow, typowo 60 sekund. Minimalny okres 5 sekund chroni urządzenie i rachunek przed przypadkową burzą telemetrii. Firmware nie wysyła kolejnych próbek częściej niż pozwala aktywny tryb.

Optymalizacje:

- publikacja tylko wybranych metryk;
- krótki JSON i brak redundantnych opisów;
- większy okres w stanie stabilnym;
- publikacja zdarzeniowa przy przekroczeniu progu;
- osobny, ograniczony czasowo tryb interakcji;
- brak retry QoS 1 dla każdej okresowej próbki;
- agregacja diagnostyki i licznik wiadomości stłumionych.

## 10.3. Klasy zdarzeń

| Klasa    | Przykład                                                | Trwałość           | Sposób dostarczenia       |
| -------- | ------------------------------------------------------- | ------------------ | ------------------------- |
| INFO     | zmiana stanu, odtworzenie linku                         | opcjonalna/RAM     | QoS 0 lub diagnostyka     |
| WARNING  | chwilowy błąd sensora, retry                            | RAM z limitowaniem | QoS 0                     |
| ALARM    | przekroczenie progu, błąd wymagający operatora          | trwały dziennik    | QoS 1                     |
| CRITICAL | utrata integralności, rollback, wielokrotny błąd startu | trwały dziennik    | QoS 1 + stabilny event ID |

Ważne zdarzenie otrzymuje stabilny identyfikator. Po publikacji oczekuje na PUBACK. Dopiero potwierdzony event jest oznaczany jako dostarczony w trwałym dzienniku. Ponieważ QoS 1 dopuszcza duplikaty, backend używa identyfikatora do idempotentnego ingestu.

## 10.4. Trwały dziennik zdarzeń

Zamiast ośmiu wpisów wyłącznie w RAM, aktualna architektura zawiera:

- kolejkę roboczą o pojemności 16 pozycji;
- journal w dedykowanym sektorze Flash dla ALARM/CRITICAL;
- rekordy z CRC i stanem dostarczenia;
- odtworzenie oczekujących zdarzeń po restarcie;
- usunięcie/oznaczenie po PUBACK;
- ograniczenie liczby zapisów przez trwałość tylko klas ważnych.

W produkcie o bardzo dużej liczbie zdarzeń FRAM lub zewnętrzna pamięć z wear levelingiem byłaby korzystniejsza. W bieżącym zakresie obciążenie jest ograniczane progami i throttlingiem.

## 10.5. Diagnostyka

Logger:

- formatuje wpis w ograniczonym buforze;
- umieszcza go w kolejce z timeoutem zero;
- używa `HAL_UART_Transmit_IT`, a nie blokującego `HAL_UART_Transmit`;
- odrzuca wpis przy pełnej kolejce i zwiększa licznik drop;
- nie wykonuje printów w przerwaniach Ethernet;
- filtruje poziom logowania;
- nie wypisuje kluczy, certyfikatów, ownership tokenów ani pełnych presigned URL.

Bezpośredni, aktywnie oczekujący UART pozostaje wyłącznie w obsłudze HardFault, gdzie system i tak znajduje się w stanie krytycznym.

Diagnostyka chmurowa podlega:

- minimalnemu interwałowi;
- maksymalnemu rozmiarowi;
- filtrowaniu poziomu;
- agregacji powtarzających się komunikatów;
- sanitacji tekstu;
- odrzucaniu nadmiaru zamiast blokady.

## 10.6. Komendy

Ogólny kontrakt:

```json
{
  "schemaVersion": 1,
  "commandId": "uuid",
  "name": "set_led",
  "expiresAt": "2026-07-30T12:05:00Z",
  "payload": {
    "state": true
  }
}
```

Wynik:

```json
{
  "schemaVersion": 1,
  "commandId": "uuid",
  "status": "SUCCEEDED",
  "detail": "led_updated"
}
```

Firmware waliduje wersję, nazwę, wymagane pola, rozmiar i termin ważności. `commandId` zapewnia korelację oraz może służyć do deduplikacji.

## 10.7. Tryb pełnej interakcji

Tryb interakcji jest czasowym profilem serwisowym, a nie stałym zwiększeniem częstotliwości. Obsługiwane komendy:

- `interaction.start`;
- `interaction.stop`;
- `interaction.status`.

Parametry:

| Parametr                       |    Wartość |
| ------------------------------ | ---------: |
| domyślny czas                  |      300 s |
| minimum                        |       30 s |
| maksimum                       |     1800 s |
| telemetria podczas interakcji  |  około 5 s |
| diagnostyka podczas interakcji | około 10 s |

Kryteria uruchomienia mogą obejmować komendę z chmury, lokalne zdarzenie serwisowe albo timer. Bieżąca implementacja zapewnia komendę i automatyczne wygaśnięcie. Po wygaśnięciu przywracane są wartości z konfiguracji, co ogranicza ryzyko kosztowej lub diagnostycznej „sesji bez końca”.

## 10.8. Zachowanie offline

Podczas utraty sieci:

- pomiary lokalne mogą być kontynuowane;
- okresowa telemetria może zostać pominięta zamiast bez końca kolejkowana;
- ALARM/CRITICAL trafia do trwałego dziennika;
- Shadow desired pozostaje w AWS;
- Jobs pozostaje w kolejce AWS;
- po odzyskaniu połączenia firmware wznawia sesję, raportuje istotne zdarzenia i synchronizuje stan.

# 11. AWS IoT Jobs i pobieranie plików

## 11.1. Rola Jobs

AWS IoT Job nie jest samym plikiem ani topicem. Jest rekordem operacji skierowanej do Thing lub grupy, który:

- ma `jobId`;
- przechowuje dokument parametrów;
- ma stan wykonania, np. `QUEUED`, `IN_PROGRESS`, `SUCCEEDED`, `FAILED`;
- pozwala urządzeniu pobrać następne oczekujące zadanie;
- przyjmuje szczegóły fazy i wyniku;
- pozwala aplikacji lub operatorowi odczytać historię.

W projekcie Jobs służy do:

- walidacji dokumentu bez pobierania (`validate-only`);
- pobrania zwykłego pliku serwisowego do stagingu;
- dostarczenia podpisanego pakietu firmware;
- raportowania postępu i finalnego wyniku OTA.

## 11.2. Inicjalizacja po MQTT

Po podstawowych subskrypcjach urządzenie:

1. subskrybuje `start-next/accepted` i `start-next/rejected`;
2. subskrybuje wildcard aktualizacji wykonania accepted/rejected;
3. subskrybuje `notify-next`;
4. publikuje żądanie `start-next`;
5. analizuje odpowiedź albo stwierdza brak oczekującego wykonania.

`notify-next` nie zawiera całego wykonania; jest sygnałem, by ponownie wykonać `start-next`. Zapobiega to ciągłemu pollingowi.

## 11.3. Dokument Job

Uproszczony dokument pobrania:

```json
{
  "schemaVersion": 1,
  "operation": "stage-file",
  "mode": "download",
  "artifact": {
    "url": "https://presigned.example/...",
    "size": 21,
    "sha256": "64-hex"
  }
}
```

Dokument firmware zawiera dodatkowo powiązanie z oczekiwaną wersją obrazu, typem pakietu i polityką instalacji. Presigned URL jest krótkotrwały i nie powinien być zapisywany w bazie ani logowany.

## 11.4. Walidacja dokumentu

Przed rozpoczęciem:

- `schemaVersion` musi być obsługiwana;
- `operation` i `mode` muszą należeć do białej listy;
- URL musi używać HTTPS i mieścić się w limicie, obecnie do 2048 znaków;
- rozmiar musi być dodatni i nie przekraczać pojemności stagingu;
- SHA-256 musi mieć 64 poprawne znaki hex;
- wersja firmware musi być liczbą i spełniać reguły anti-rollback;
- nieznane pola nie mogą zmieniać semantyki parsera;
- cały dokument musi zmieścić się w kontrolowanych buforach.

Wcześniejszy limit 1024 znaków okazał się zbyt mały dla rzeczywistego S3 presigned URL o długości 1495 znaków, dlatego limit został świadomie podniesiony i przetestowany.

## 11.5. Maszyna stanów HTTPS

Downloader nie wykonuje jednej długiej funkcji blokującej. Przechodzi przez stany:

```text
IDLE
  → DNS
  → TCP_CONNECT
  → TLS_HANDSHAKE
  → SEND_REQUEST
  → READ_HEADERS
  → READ_BODY_AND_WRITE
  → VERIFY
  → SUCCEEDED
  ↘ RETRY_WAIT → DNS
  ↘ FAILED
```

Każdy krok:

- wykonuje ograniczoną porcję pracy;
- używa nieblokujących socketów/`MSG_DONTWAIT`;
- ma deadline;
- oddaje procesor;
- sprawdza stan sieci;
- może przejść do retry z bounded backoff.

## 11.6. Weryfikacja HTTPS

Połączenie pobierające:

- używa osobnego kontekstu TLS;
- weryfikuje root CA i nazwę hosta;
- odrzuca przekierowania lub hosty niezgodne z polityką;
- nie obniża walidacji certyfikatu dla wygody testów;
- nie zapisuje URL w logach;
- akceptuje odpowiedź dopiero po poprawnym statusie i nagłówkach;
- kontroluje `Content-Length` względem dokumentu Job.

## 11.7. Zapis do stagingu

Flash jest programowany sekwencyjnie w jednostkach zgodnych z STM32H7, tj. 32-bajtowych Flash words. Ostatnia niepełna jednostka jest buforowana i dopełniana w kontrolowany sposób, ale do SHA-256 trafiają wyłącznie rzeczywiste bajty payloadu.

Procedura:

1. weryfikacja pojemności;
2. przygotowanie nieaktywnego slotu;
3. kasowanie wymaganych sektorów przez manager Flash;
4. odbiór fragmentu;
5. aktualizacja kontekstu SHA-256;
6. programowanie Flash;
7. odczyt kontrolny;
8. po zakończeniu dokładna kontrola liczby bajtów;
9. ponowne obliczenie SHA-256 z Flash;
10. zapis markera `READY` jako ostatnia operacja.

Rozróżnienie błędów `size mismatch`, `hash mismatch`, `flash program`, `readback`, `timeout` i `TLS verify` upraszcza diagnostykę i zapobiega błędnym wnioskom.

## 11.8. Retry i status

Typowa polityka:

- do trzech prób transferu;
- narastający backoff;
- odpowiedź Jobs oczekiwana ograniczony czas;
- maksymalny czas kroku operacji;
- całkowity timeout wykonania około 10 minut;
- po sukcesie lub nieodwracalnym błędzie publikacja statusu z krótkim `detail`.

Statusy zawierają fazę, np.:

```text
STARTING → DOWNLOADING → VERIFYING → STAGED
```

W przypadku pełnego OTA status `SUCCEEDED` nie jest publikowany natychmiast po zapisie pliku. Ostateczny sukces następuje dopiero po instalacji, starcie nowego obrazu i potwierdzeniu zdrowia.

# 12. Pełne OTA i bootloader

## 12.1. Różnica między stagingiem a OTA

Pobranie pliku, sprawdzenie SHA-256 i zapis do Flash realizuje bezpieczny staging, ale samo w sobie nie jest pełnym OTA. Pełne OTA wymaga dodatkowo:

- jednoznacznego formatu obrazu;
- podpisu cyfrowego;
- bootloadera niezależnego od aktualizowanej aplikacji;
- ochrony przed cofnięciem wersji;
- odporności na zanik zasilania;
- trial boot;
- potwierdzenia zdrowego startu;
- automatycznego rollbacku;
- wiarygodnego raportowania stanu po restarcie.

Wszystkie te elementy istnieją w bieżącej architekturze.

## 12.2. Łańcuch zaufania

```text
prywatny klucz podpisujący (offline/CI/HSM)
        │ podpis ECDSA P-256
        ▼
pakiet OTA3 ──HTTPS/S3──► secondary slot STM
        │                        │
        │ SHA-256 + signature    │ weryfikacja aplikacji
        ▼                        ▼
                           bootloader ponownie weryfikuje
                                  │
                                  ▼
                            instalacja / trial
                                  │
                     health confirm albo rollback
```

![Łańcuch zaufania i cykl pełnej aktualizacji OTA](assets/diagram_ota.png)

W firmware i bootloaderze znajduje się wyłącznie publiczny trust anchor. Jego ujawnienie nie pozwala podpisywać obrazów. Prywatny klucz podpisujący musi pozostawać poza repozytorium i poza aplikacją.

## 12.3. Format pakietu OTA3

Pakiet ma nagłówek o długości 1024 bajtów i payload firmware. Nagłówek zawiera:

- magic i wersję formatu;
- identyfikator docelowej platformy STM32H753;
- wersję obrazu;
- długość payloadu;
- SHA-256 payloadu;
- algorytm podpisu;
- fingerprint trust anchor;
- podpis ECDSA P-256 kanonicznego digestu;
- CRC metadanych;
- flagi kompatybilności.

Podpis obejmuje krytyczne pola nagłówka i hash payloadu, dlatego atakujący nie może bez ponownego podpisania:

- zmienić wersji;
- podmienić docelowej platformy;
- zmienić długości;
- podmienić payloadu;
- aktywować niedozwolonych flag.

## 12.4. Weryfikacja w aplikacji STM

Przed oznaczeniem slotu jako gotowy aplikacja:

1. waliduje magic, wersję formatu i długość;
2. sprawdza target ID;
3. sprawdza spójność rozmiaru pakietu;
4. oblicza SHA-256 payloadu ze staging Flash;
5. porównuje hash stałoczasowo;
6. weryfikuje podpis publicznym trust anchorem;
7. sprawdza CRC i wersję;
8. zapisuje kontrolowany stan `STAGED`.

Jest to wczesna walidacja. Ostateczną decyzję podejmuje bootloader, ponieważ aplikacja będąca przedmiotem aktualizacji nie może być jedyną granicą zaufania.

## 12.5. Bootloader

Bootloader zajmuje wydzielone 128 KiB na początku Flash i:

- uruchamia się przed aplikacją;
- odczytuje dziennik OTA;
- waliduje primary i secondary;
- sprawdza podpis niezależnie;
- wykonuje resumable swap sektorów;
- ustawia trial state;
- liczy niepotwierdzone starty;
- wymusza anti-rollback;
- uruchamia rollback, jeżeli nowy obraz nie zostanie potwierdzony;
- przekazuje sterowanie do wektora aplikacji po sprawdzeniu adresów.

Bootloader powinien być chroniony produkcyjnie przed zapisem i odczytem odpowiednimi option bytes. Sama poprawność logiczna nie chroni go przed fizycznym programatorem pozostawionym w trybie debug.

## 12.6. Resumable swap

Bezpośrednie nadpisanie primary byłoby ryzykowne. Zanik zasilania w połowie pozostawiłby urządzenie bez działającego obrazu. Dlatego swap korzysta ze scratch i journal:

1. zapisz stan kroku w journal;
2. skopiuj fragment primary do scratch;
3. zweryfikuj;
4. skopiuj fragment secondary do primary;
5. zweryfikuj;
6. skopiuj stary fragment ze scratch do secondary;
7. zatwierdź krok;
8. przejdź do kolejnego sektora.

Po restarcie bootloader odczytuje ostatni zatwierdzony krok i bezpiecznie kontynuuje. Każdy stan journal ma CRC i monotoniczną sekwencję.

## 12.7. Trial boot i health confirmation

Nowy obraz nie staje się natychmiast „dobry”. Jest uruchamiany jako trial. Aplikacja potwierdza zdrowie dopiero po:

- poprawnej inicjalizacji lokalnych usług;
- odczycie i walidacji lokalnych magazynów;
- uruchomieniu watchdog;
- osiągnięciu stabilnego punktu startu.

Potwierdzenie nie zależy bezpośrednio od dostępności AWS. Brak Internetu nie powinien spowodować rollbacku poprawnego firmware. Połączenie chmurowe jest raportowane osobno.

Jeżeli obraz trzykrotnie uruchomi się bez potwierdzenia, bootloader przywraca poprzedni obraz. Chroni to przed HardFault, deadlockiem, nieprawidłową konfiguracją zegara lub innym błędem wczesnego startu.

## 12.8. Anti-rollback

Bootloader utrzymuje minimalną zaakceptowaną wersję. Pakiet o wersji niższej jest odrzucany, nawet jeśli ma poprawny stary podpis. Zapobiega to instalacji znanej podatnej wersji.

`allowRollback` z konfiguracji nie powinno omijać kryptograficznego minimum produkcyjnego. Może sterować kontrolowanym rollbackiem serwisowym wyłącznie powyżej bezpiecznego floor i w granicach jawnej polityki.

## 12.9. Raportowanie Job po restarcie

Przed restartem firmware zapisuje trwałe powiązanie:

- AWS job ID;
- oczekiwana wersja;
- faza;
- numer wykonania;
- powód restartu.

Po uruchomieniu nowego obrazu:

1. ota manager odczytuje pending Job;
2. potwierdza, że działa oczekiwana wersja;
3. czeka na lokalny health confirm;
4. odtwarza MQTT;
5. publikuje `phase=HEALTHY`, `detail=image_confirmed`;
6. dopiero wtedy publikuje `SUCCEEDED`;
7. backend odświeża wykonanie i aktualizuje historię.

Jeśli nastąpi rollback, Job otrzymuje `FAILED` albo odpowiedni stan z informacją o przywróceniu.

## 12.10. Narzędzia pakowania

Repozytorium zawiera narzędzia do:

- utworzenia lub konfiguracji trust anchor;
- pakowania firmware do OTA3;
- podpisania kanonicznego digestu;
- weryfikacji pakietu poza STM;
- przygotowania lokalnego testu;
- przygotowania testu rollback.

Do repozytorium trafiają skrypty i publiczny trust anchor, ale nie prywatny klucz podpisujący. Artefakt Release może być publikowany jako build, natomiast pliki pośrednie zawierające lokalne ścieżki lub sekrety nie powinny być commitowane.

# 13. Mapa pamięci Flash STM32H753

STM32H753 dysponuje dwubankową pamięcią Flash 2 MiB. Bieżący layout:

| Zakres                  | Rozmiar | Przeznaczenie                   |
| ----------------------- | ------: | ------------------------------- |
| `0x08000000–0x0801FFFF` | 128 KiB | bootloader                      |
| `0x08020000–0x0809FFFF` | 512 KiB | primary signed application slot |
| `0x080A0000–0x080BFFFF` | 128 KiB | trwały journal zdarzeń          |
| `0x080C0000–0x080DFFFF` | 128 KiB | credential slot A               |
| `0x080E0000–0x080FFFFF` | 128 KiB | credential slot B               |
| `0x08100000–0x0811FFFF` | 128 KiB | OTA control journal             |
| `0x08120000–0x0819FFFF` | 512 KiB | secondary/staging signed slot   |
| `0x081A0000–0x081BFFFF` | 128 KiB | OTA scratch                     |
| `0x081C0000–0x081DFFFF` | 128 KiB | configuration slot A            |
| `0x081E0000–0x081FFFFF` | 128 KiB | configuration slot B            |

![Mapa dwubankowej pamięci Flash STM32H753](assets/diagram_flash_map.png)

Payload aplikacji w slocie zaczyna się po nagłówku `0x400`, dlatego maksymalny payload wynosi:

```text
512 KiB - 1024 B = 523 264 B
```

## 13.1. Zasady layoutu

- Bootloader i primary znajdują się w Banku 1.
- Secondary, scratch i konfiguracja znajdują się w Banku 2.
- Credential store i event journal używają wydzielonych sektorów i nie nakładają się na slot aplikacji.
- Linker script aplikacji uwzględnia przesunięcie wektora i maksymalny rozmiar primary.
- Każda zmiana layoutu wymaga jednoczesnej aktualizacji bootloadera, aplikacji, linker scriptów, narzędzi pakowania i dokumentacji.

## 13.2. Operacje Flash i współbieżność

Kasowanie sektora trwa znacznie dłużej niż pojedynczy zapis. Aby nie zatrzymywać komunikacji:

- operacje są kolejkowane w managerze Flash;
- task komunikacyjny nie wykonuje nieograniczonego kasowania synchronicznie;
- krytyczny kod zapisu credential w Banku 1 jest wykonywany w sposób bezpieczny dla fetchu instrukcji, z odpowiednim umieszczeniem kodu krytycznego w RAM lub kontrolowanym oknem;
- watchdog jest świadomie karmiony przez supervisor tylko przy postępie;
- marker zatwierdzenia jest zapisywany na końcu;
- po zapisie wykonywany jest readback.

## 13.3. Zużycie Flash

Dual-slot zapewnia atomowość, lecz nie jest pełnym wear levelingiem. Ograniczenie częstotliwości zmian konfiguracji, zapis tylko przy zmianie oraz journal dla zdarzeń ważnych zmniejszają zużycie. Dla produktu z częstymi zapisami właściwą dalszą pracą jest FRAM/MRAM albo zewnętrzny wear-leveled store.

# 14. Aplikacja webowa i backend

## 14.1. Technologie

- Vue 3, Vite, Pinia, PrimeVue i ECharts;
- NestJS 11;
- MQTT worker w Node.js;
- Prisma ORM;
- PostgreSQL;
- Socket.IO;
- AWS SDK dla operacji control plane;
- Argon2, JWT i cookies dla sesji.
- Playwright i axe-core dla testów przeglądarkowych UI z mockowanym API oraz automatycznej kontroli dostępności;
- Docker Compose i Nginx jako profil wdrożenia produkcyjnego;
- wersjonowane migracje Prisma, backup i polityka retencji.

## 14.2. Moduły domenowe API

| Moduł         | Odpowiedzialność                                             |
| ------------- | ------------------------------------------------------------ |
| Auth          | rejestracja, logowanie, refresh, logout i bieżący użytkownik |
| Users         | administracja kontami                                        |
| Devices       | lista, szczegóły, przypisania, stan i komendy                |
| Telemetry     | latest, historia i parametry częstotliwości                  |
| Events        | lista i potwierdzanie zdarzeń                                |
| Diagnostics   | logi i sterowanie profilem debug                             |
| Configuration | desired/reported, historia i synchronizacja Shadow           |
| Provisioning  | bootstrap AWS, token przypisania i potwierdzone przejęcie    |
| Jobs          | tworzenie, retry, refresh i historia wykonań                 |
| Firmware      | rejestr podpisanych pakietów, upload i trust anchor metadata |
| Dashboard     | zagregowany stan systemu                                     |
| AWS           | stan integracji                                              |
| IoT ingest    | wewnętrzny odbiór komunikatów od workera                     |
| Messaging     | publikowanie MQTT i korelacja                                |
| Operations    | health/readiness, metryki, retencja i obsługa DLQ            |
| Exports       | kontrolowany eksport telemetrii, zdarzeń i diagnostyki       |

## 14.3. Najważniejsze endpointy logiczne

Dokładny prefiks wdrożenia jest konfigurowalny; typowe ścieżki:

| Metoda    | Ścieżka logiczna                   | Cel                               |
| --------- | ---------------------------------- | --------------------------------- |
| POST      | `/auth/register`                   | utworzenie konta                  |
| POST      | `/auth/login`                      | sesja                             |
| POST      | `/auth/refresh`                    | odnowienie access token           |
| POST      | `/auth/logout`                     | zakończenie sesji                 |
| GET       | `/auth/me`                         | profil                            |
| GET       | `/users`                           | katalog kont administratora       |
| POST      | `/users/invitations`               | jednorazowe zaproszenie do konta  |
| GET/POST  | `/devices`                         | lista i utworzenie wpisu          |
| GET/PATCH | `/devices/:id`                     | szczegóły i metadane              |
| GET       | `/devices/:id/telemetry`           | historia urządzenia               |
| GET       | `/devices/:id/events`              | zdarzenia urządzenia              |
| POST      | `/devices/:id/commands`            | krótka komenda MQTT               |
| POST      | `/devices/:id/assignments`         | nadanie lub zmiana roli           |
| DELETE    | `/devices/:id/assignments/:userId` | odebranie dostępu                 |
| POST      | `/devices/:id/decommission`        | kontrolowane wycofanie urządzenia |
| POST      | `/devices/:id/recommission`        | ponowne dopuszczenie urządzenia   |
| GET/PUT   | `/configuration/:deviceId`         | konfiguracja i desired Shadow     |
| GET       | `/configuration/:deviceId/history` | audyt zmian                       |
| GET/POST  | `/jobs`                            | lista i utworzenie operacji       |
| GET       | `/jobs/:id`                        | szczegóły                         |
| POST      | `/jobs/:id/retry`                  | jawne ponowienie                  |
| POST      | `/jobs/:id/refresh`                | odświeżenie z AWS                 |
| POST      | `/jobs/:id/cancel`                 | anulowanie operacji               |
| POST      | `/jobs/rollback`                   | kontrolowany rollback firmware    |
| GET/POST  | `/firmware`                        | lista/rejestracja pakietów        |
| POST      | `/firmware/upload`                 | walidacja i zapis podpisanego OTA |
| PATCH     | `/firmware/:id/deprecate`          | wycofanie wydania                 |
| PATCH     | `/firmware/:id/restore`            | ponowne dopuszczenie wydania      |
| GET       | `/dashboard`                       | agregaty                          |
| GET       | `/aws/status`                      | kontrolowany status integracji    |
| POST      | `/iot-ingest/messages`             | wewnętrzny ingest workera         |
| GET       | `/operations/health`               | liveness API                      |
| GET       | `/operations/ready`                | readiness API i bazy              |
| GET       | `/operations/metrics`              | metryki administracyjne           |
| GET/POST  | `/operations/ingest/dead-letters`  | inspekcja i ponowienie DLQ        |
| GET       | `/exports/:resource`               | walidowany eksport CSV            |

## 14.4. Worker MQTT

Worker:

1. zestawia własną sesję MQTT z unikalnym client ID;
2. subskrybuje wzorce tematów wszystkich urządzeń;
3. odbiera payload i topic;
4. waliduje maksymalny rozmiar;
5. wyodrębnia device ID;
6. mapuje typ komunikatu;
7. dla Shadow `update/documents` wyodrębnia reported;
8. umieszcza znormalizowany komunikat w trwałej kolejce dostarczenia;
9. wysyła rekord do API z wewnętrznym sekretem ingest;
10. ponawia błędy sieciowe, HTTP 408/425/429 i 5xx z backoff;
11. przenosi trwałe błędy i rekordy po limicie prób do dead-letter;
12. loguje metadane, lecz nie sekrety;
13. odtwarza połączenie po rozłączeniu i opróżnia kolejkę po powrocie API.

Worker i API mogą mieć osobne MQTT client ID. AWS IoT rozłącza poprzednią sesję przy powtórzeniu tego samego client ID, dlatego unikalność jest warunkiem stabilności. Plik kolejki jest zapisywany przez plik tymczasowy, `fsync` i atomową zmianę nazwy. W Docker Compose znajduje się na osobnym wolumenie, dzięki czemu przetrwa restart workera. Prywatny interfejs administracyjny workera pozwala API przeglądać i ponawiać DLQ bez bezpośredniego dostępu do pliku.

## 14.5. Realtime

Po zapisie telemetrii, zdarzenia albo wyniku komendy API emituje zdarzenie Socket.IO. Frontend aktualizuje aktywny widok bez odświeżania całej strony. REST pozostaje źródłem początkowego stanu i historii; realtime dostarcza przyrosty. Osobny sweep obecności działa niezależnie od otwierania widoku i wyznacza timeout adaptacyjnie na podstawie częstotliwości telemetrii oraz MQTT keep-alive. Po przekroczeniu progu ustawia urządzenie `OFFLINE`, a świeży status, heartbeat, telemetria lub diagnostyka przywracają `ONLINE`.

## 14.6. Role i autoryzacja

System rozróżnia:

- role systemowe, np. administrator i zwykły użytkownik;
- role per urządzenie, np. podgląd, operator, serwis.

Autoryzacja jest sprawdzana w backendzie. Ukrycie przycisku w Vue nie jest kontrolą bezpieczeństwa. Operacje wysokiego ryzyka — konfiguracja, tryb serwisowy, Jobs i firmware — wymagają właściwej roli i powinny zostawiać historię.

## 14.7. Bezpieczeństwo sesji

- hasła są hashowane Argon2;
- access i refresh tokeny mają osobne sekrety;
- refresh może być przechowywany w cookie HttpOnly;
- `Secure` jest wymagane w produkcji HTTPS;
- CORS ogranicza frontend origin;
- Helmet ustawia nagłówki bezpieczeństwa;
- globalna walidacja DTO usuwa lub odrzuca nieznane pola;
- logi nie zawierają haseł, JWT ani kluczy.
- każde logowanie tworzy odrębną sesję; refresh token jest zapisywany wyłącznie jako hash i rotowany;
- wylogowanie unieważnia tylko bieżącą sesję przeglądarki;
- endpointy rejestracji, logowania i refresh mają oddzielne limity prób;
- publiczna rejestracja jest domyślnie wyłączona w profilu produkcyjnym;
- produkcyjny start odrzuca słabe lub domyślne sekrety, HTTP origin i `COOKIE_SECURE=false`.

Wartości typu `change-me-*` są dopuszczalne wyłącznie lokalnie. Start produkcyjny powinien odmawiać pracy przy domyślnych sekretach.

## 14.8. Firmware w aplikacji

Aplikacja przyjmuje podpisany pakiet i:

- sprawdza strukturę OTA3;
- oblicza checksum pakietu;
- odczytuje wersję obrazu;
- sprawdza podpis względem publicznego trust anchor;
- wymusza unikalność `imageVersion`;
- opcjonalnie wysyła plik do S3;
- przechowuje klucz obiektu, nie presigned URL;
- tworzy AWS IoT Job z krótkotrwałym URL;
- zapisuje lokalny Job i historię;
- odświeża wynik po powrocie urządzenia.
- blokuje przypadkowy downgrade przed utworzeniem Job;
- pozwala oznaczyć wydanie jako wycofane i przywrócić je bez usuwania historii;
- obsługuje anulowanie, retry i jawny Job rollback zgodny z polityką anti-rollback urządzenia.

Unikalne ograniczenia `Firmware.imageVersion` i `Job.awsJobId` chronią przed duplikacją, a zapisy są odporne na częściowy błąd operacji AWS/DB.

## 14.9. Widoki webowe

| Widok          | Zawartość                                                 |
| -------------- | --------------------------------------------------------- |
| Dashboard      | liczba urządzeń, online/offline, alarmy, ostatnie pomiary |
| Devices        | lista, filtr, stan i przypisania                          |
| Device details | status, ostatnia telemetria, zdarzenia i akcje            |
| Telemetry      | wykresy i historia                                        |
| Events         | severity, status i acknowledgment                         |
| Diagnostics    | logi, poziom i tryb serwisowy                             |
| Configuration  | desired, reported, sync status i historia                 |
| Provisioning   | stan rejestracji i narzędzia operatorskie                 |
| Jobs           | stan lokalny/AWS, faza, retry i szczegóły                 |
| Firmware       | wersje, integralność, trust anchor i upload               |

Frontend posiada wspólny system jasnego i ciemnego motywu, responsywną nawigację oraz układ przetestowany dla mobilnego viewportu 390×844. Komponenty formularzy używają własnych, dostępnych klawiaturą selektorów zamiast niespójnych kontrolek systemowych. Widok telemetrii ładuje bibliotekę wykresów asynchronicznie, a każdy wykres ma równoległą reprezentację tabelaryczną.

## 14.10. Odporność operacyjna aplikacji

- timeout komend jest rozliczany przez cykliczny proces, a nie dopiero podczas otwierania szczegółów;
- telemetria i diagnostyka mają konfigurowaną retencję oraz ręczne uruchomienie procesu administracyjnego;
- zdarzenia, historia konfiguracji, Jobs i komendy pozostają śladem audytowym;
- konfiguracja produkcyjna przechodzi walidację fail-fast przed startem API i workera;
- endpointy `health`, `ready` i `metrics` rozdzielają liveness od zależności operacyjnych;
- eksport CSV ma walidowany zakres i nie wymaga ujawniania poświadczeń AWS;
- stan połączenia AWS w UI rozróżnia awarię, retry i odzyskanie zamiast pozostawiać nieaktualny status.

## 14.11. Wdrożenie aplikacji

Profil produkcyjny składa się z PostgreSQL, migracji wykonywanych jako osobny krok, API, workera, frontendu statycznego oraz Nginx kończącego HTTPS. Certyfikaty i klucze są montowane tylko do odczytu i nie trafiają do obrazów. `prisma db push` pozostaje narzędziem laboratoryjnym; produkcja używa `prisma migrate deploy`, backupu przed migracją i testowanej procedury odtworzenia. Skrypty operacyjne obejmują backup z kontrolą SHA-256, restore wymagający jawnego potwierdzenia oraz bezpieczną rotację lokalnych sekretów.

# 15. Infrastruktura AWS

## 15.1. Fleet Provisioning stack

Szablon CloudFormation tworzy:

- tabelę DynamoDB `AllowedDevices` w trybie on-demand;
- szyfrowanie tabeli i point-in-time recovery;
- rolę IAM rejestracji;
- claim policy;
- device policy;
- Lambda pre-provisioning hook;
- uprawnienie IoT do wywołania Lambda;
- template Fleet Provisioning;
- przypięcie claim policy do podanego claim certificate.

Stack nie zawiera certyfikatów ani prywatnych kluczy. Claim certificate ARN jest parametrem.

## 15.2. Polityka indywidualnego urządzenia

Zasada najmniejszych uprawnień:

- `iot:Connect` wyłącznie jako własny client ID/Thing;
- wymagane przypięcie certyfikatu do Thing;
- `iot:Publish`, `iot:Receive`, `iot:Subscribe` wyłącznie dla:
  - własnego prefiksu `iot/.../devices/{Thing}/*`;
  - własnych tematów Jobs;
  - własnego named Shadow `config`;
- brak wildcard dostępu do innych urządzeń;
- brak operacji administracyjnych AWS.

Policy z `Resource: "*"` była przydatna diagnostycznie, ale nie jest właściwym stanem docelowym.

## 15.3. Uprawnienia aplikacji

Minimalny zakres lokalnej roli/profilu używanego do OTA:

- `s3:PutObject` do określonego bucket/prefix;
- `s3:GetObject` potrzebne do presigned download;
- `iot:DescribeThing`;
- `iot:CreateJob`;
- `iot:DescribeJobExecution`;
- opcjonalnie ograniczone `iot:DescribeJob`/`CancelJobExecution`, jeśli UI to obsługuje.

IAM nie powinien otrzymywać administracyjnego `iot:*` ani `s3:*` dla całego konta.

## 15.4. Zasoby stałe i koszt bezczynności

- IoT policies, Thing, certificate metadata, Fleet template i IAM role nie generują same z siebie znaczącego ruchu rozliczeniowego.
- DynamoDB on-demand bez odczytów/zapisów nie nalicza opłat za capacity, ale point-in-time recovery jest rozliczany według rozmiaru tabeli.
- Lambda bez wywołań nie zużywa czasu wykonania.
- S3 nalicza storage za istniejące artefakty oraz requesty.
- CloudWatch Logs może naliczać ingest i retencję, jeśli logowanie jest aktywne.
- AWS IoT rozlicza aktywne minuty połączeń, wiadomości i operacje Shadow/registry według regionu.

Zasób „wiszący” nie zawsze oznacza koszt zero, dlatego po testach należy sprawdzić S3, log groups, PITR, Device Defender i ewentualne stałe usługi.

# 16. Analiza bezpieczeństwa i odporności

## 16.1. Granice zaufania

1. **sprzęt ↔ firmware** — UID, Flash, option bytes, debug;
2. **firmware ↔ AWS endpoint** — TLS, czas, CA i certyfikat klienta;
3. **claim ↔ indywidualna tożsamość** — hook, allowlista i template;
4. **AWS MQTT ↔ worker** — certyfikat i policy backendu;
5. **worker ↔ API** — wewnętrzny secret i ograniczony endpoint;
6. **API ↔ przeglądarka** — HTTPS, JWT/cookie, CORS i autoryzacja;
7. **API ↔ AWS control plane** — IAM;
8. **proces podpisywania ↔ aplikacja** — tylko podpisany artefakt i publiczny trust anchor.

## 16.2. STRIDE — skrócona analiza

| Kategoria              | Przykład                                   | Kontrola                                                                 |
| ---------------------- | ------------------------------------------ | ------------------------------------------------------------------------ |
| Spoofing               | urządzenie podszywa się pod inne Thing     | unikalny certyfikat, IsAttached, client ID == Thing, allowlista UID      |
| Tampering              | podmiana firmware w S3 lub transmisji      | HTTPS, SHA-256 i ECDSA sprawdzane także przez bootloader                 |
| Repudiation            | operator zaprzecza zmianie konfiguracji    | użytkownik, historia konfiguracji, command/job ID i timestamp            |
| Information disclosure | wyciek klucza lub URL w logu               | brak logowania sekretów, izolacja klucza podpisującego, ograniczone logi |
| Denial of service      | burza diagnostyki lub brak deskryptorów TX | throttling, limity buforów, timeouty, bounded retry, watchdog            |
| Elevation of privilege | viewer uruchamia OTA                       | backendowe guardy ról i per-device assignment                            |

## 16.3. Ochrona kluczy

Dual-slot i CRC chronią spójność, nie poufność wobec fizycznego odczytu. Minimum produkcyjne:

- RDP i write protection dla bootloadera/trust anchor;
- PCROP/WRP tam, gdzie odpowiadają modelowi aktualizacji;
- wyłączenie lub kontrolowane odblokowanie SWD/JTAG;
- secure element dla klucza urządzenia;
- bezpieczna produkcja i personalizacja;
- rotacja/unieważnienie certyfikatów;
- krótszy zasięg wspólnego claim;
- monitorowanie anomalii.

Włączenie RDP jest zmianą operacyjną o wysokim ryzyku i powinno nastąpić dopiero po zweryfikowaniu procedury recovery oraz kopii fabrycznej.

## 16.4. Watchdog

IWDG ma około 32 sekund. Nie jest karmiony „w ciemno” z jednego timera. Supervisor ocenia heartbeat krytycznych tasków. Jeżeli sieć, MQTT lub operacja Flash nie wykazuje postępu, brak odświeżenia prowadzi do kontrolowanego restartu.

Po restarcie reset cause jest raportowany. Bootloader rozróżnia zwykły restart od nieudanego trial boot.

## 16.5. MPU

MPU definiuje regiony:

- execute-never dla danych;
- niecache'owalne bufory DMA;
- ograniczenia zapisu do obszarów krytycznych.

Bieżący projekt korzysta jednak z nie-MPU portu FreeRTOS, więc taski pozostają uprzywilejowane. Konfiguracja MPU wzmacnia ochronę przypadkowych wykonań i cache coherency, ale nie zapewnia pełnej izolacji procesów. Pełna separacja wymaga migracji do FreeRTOS MPU port i jawnych privileged/unprivileged tasks.

## 16.6. Zależności i CVE

Firmware używa obecnie Mbed TLS 3.6.7 i FreeRTOS 11.3.0. Migracja została wykonana razem z dostosowaniem konfiguracji, warstwy kompatybilności i testami regresji komunikacji. Repozytorium zawiera skrypty audytu wersji middleware oraz dokumentację migracji. Nie kończy to jednak procesu utrzymania bezpieczeństwa. Produkcyjny release nadal wymaga:

1. generowania SBOM dla firmware, bootloadera i aplikacji;
2. cyklicznego śledzenia CVE oraz security advisories dostawców;
3. testów regresji TLS, pamięci, cache i timingów po każdej aktualizacji;
4. zapisanej polityki czasu reakcji na podatność;
5. kontroli pochodzenia archiwów middleware i przeglądu zmian konfiguracji kryptografii;
6. jednoznacznego przypisania wersji bibliotek do każdego release firmware.

Aktualizacja biblioteki kryptograficznej jest funkcją bezpieczeństwa, nie jedynie porządkiem technicznym. Sam numer wersji nie zastępuje procesu reagowania na nowe podatności.

## 16.7. Bezpieczny start i ograniczenia

System ma podpisaną aktualizację i bootloader weryfikujący obraz. Pełne hardware root of trust wymaga dodatkowo:

- ochrony bootloadera option bytes;
- zaufanego procesu wgrywania pierwszego obrazu;
- blokady nieautoryzowanego mass erase/programming;
- ewentualnego secure elementu lub dedykowanego RoT;
- formalnego zarządzania trust anchor.

Dlatego rozwiązanie można określić jako „podpisane, odporne OTA z bootloaderem”, ale nie należy bez dodatkowych działań deklarować certyfikowanego secure boot.

## 16.8. Prywatność i minimalizacja danych

Do chmury trafiają dane techniczne urządzenia. Dobre praktyki:

- nie wysyłać sekretów ani pełnych dumpów pamięci;
- nie traktować UID jako danych uwierzytelniających;
- ograniczyć retencję logów;
- pseudonimizować identyfikatory w eksporcie badawczym;
- kontrolować dostęp do diagnostyki;
- usuwać presigned URL po użyciu;
- dokumentować, które metryki mogą ujawniać zachowanie użytkownika lub lokalizacji.

# 17. Analiza kosztów i optymalizacje

## 17.1. Zasada modelowania

Ceny AWS zmieniają się zależnie od regionu i daty. Obliczenia należy przedstawiać jako:

```text
koszt miesięczny =
  koszt połączeń
  + koszt wiadomości MQTT
  + koszt operacji Shadow/registry
  + koszt Jobs
  + koszt S3 storage/request/transfer
  + koszt Lambda/DynamoDB
  + koszt logów/monitoringu
```

Niniejszy model zweryfikowano 30 lipca 2026 r. Dokładną kwotę dla `eu-north-1` należy każdorazowo potwierdzić w AWS Pricing Calculator i cenniku regionu. Przykładowe stawki publikowane dla innych regionów są jedynie orientacyjne.

## 17.2. Liczba wiadomości telemetrycznych

Przy założeniu 30 dni:

```text
messages_per_device = 30 × 24 × 3600 / interval_seconds
```

| Interwał | Wiadomości / urządzenie / miesiąc |
| -------: | --------------------------------: |
|      5 s |                           518 400 |
|     60 s |                            43 200 |
|    300 s |                             8 640 |
|    900 s |                             2 880 |

Scenariusze:

| Liczba urządzeń |       60 s |     300 s |
| --------------: | ---------: | --------: |
|               1 |     43 200 |     8 640 |
|             100 |  4 320 000 |   864 000 |
|           1 000 | 43 200 000 | 8 640 000 |

Zmiana z 60 do 300 sekund zmniejsza liczbę wiadomości pięciokrotnie. Tryb 5 sekund powinien być czasowy, ponieważ generuje 12 razy więcej wiadomości niż interwał 60 sekund.

## 17.3. Objętość danych

Przy payloadzie 512 B:

| Scenariusz           | Payload / miesiąc, bez narzutów |
| -------------------- | ------------------------------: |
| 1 urządzenie, 60 s   |                    ok. 21,1 MiB |
| 100 urządzeń, 60 s   |                    ok. 2,06 GiB |
| 1000 urządzeń, 60 s  |                    ok. 20,6 GiB |
| 1000 urządzeń, 300 s |                    ok. 4,12 GiB |

AWS IoT może rozliczać wiadomości w blokach wielkości określonych przez cennik, dlatego zmniejszenie payloadu poniżej progu bywa ważniejsze niż oszczędzenie kilku bajtów w obrębie tego samego bloku.

## 17.4. Shadow

Koszt Shadow zależy od liczby operacji, nie od samego istnienia dokumentu. Przy normalnym użyciu:

- `get` przy każdym reconnect;
- `update reported` po zmianie konfiguracji i okresowo przy potrzebie;
- `update desired` tylko z akcji operatora.

Nie należy raportować identycznego `reported` przy każdej telemetrii. Shadow jest stanem konfiguracyjnym, nie strumieniem.

## 17.5. Diagnostyka

Największe ryzyko kosztowe to nie typowa telemetria, lecz niekontrolowana pętla błędu. Jeśli urządzenie wysyła 10 logów/s:

```text
10 × 2 592 000 s/miesiąc = 25 920 000 komunikatów na urządzenie
```

Dlatego wymagane są:

- rate limit per typ błędu;
- agregacja „powtórzono N razy”;
- zmienny poziom logowania;
- czasowy tryb interakcji;
- maksymalny payload;
- wyłączenie szczegółowych stanów TLS w produkcji.

## 17.6. Jobs i pliki

Koszt pojedynczej aktualizacji obejmuje:

- kilka/kilkanaście wiadomości Jobs;
- S3 GET i ewentualny transfer;
- storage pakietu;
- operacje backendu.

Dla obrazu około 331 KiB i małej floty jest to niewielkie wobec ciągłej telemetrii. Przy dużej flocie ważne są:

- rollout partiami;
- retry z backoff;
- kontrola równoczesności;
- wersjonowanie artefaktów;
- lifecycle S3;
- brak generowania nowego obiektu dla każdego urządzenia;
- presigned URL generowany na żądanie.

## 17.7. Provisioning

Jeden provisioning wykonuje kilka MQTT request/response, zapis DynamoDB i wywołanie Lambda. Koszt bezczynnego template/policy jest pomijalny, ale:

- PITR DynamoDB jest rozliczany według rozmiaru;
- logi Lambda/CloudWatch mogą rosnąć;
- źle działające urządzenie może wielokrotnie wywoływać provisioning.

Pięć prób i backoff ograniczają to ryzyko.

## 17.8. Zalecane budżety i alarmy

- AWS Budget z niskim progiem, np. 1 USD dla laboratorium;
- osobny alert prognozowany i rzeczywisty;
- Cost Anomaly Detection;
- CloudWatch alarm na nietypową liczbę wywołań Lambda;
- metryka liczby MQTT disconnect/reconnect;
- lifecycle S3 dla starych firmware;
- ograniczona retencja log groups.

Budget powiadamia, ale nie zatrzymuje automatycznie usług.

# 18. Strategia i wyniki testów

## 18.1. Poziomy testów

1. **unit** — logika parserów, walidacji, usług i transformacji;
2. **build/static** — kompilacja Release, typecheck, lint i format;
3. **component** — credential store, Flash, sensory, watchdog, OTA parser;
4. **integration** — STM ↔ AWS, worker ↔ API, API ↔ DB;
5. **end-to-end** — przeglądarka → API → AWS → STM → AWS → worker → API → UI;
6. **fault injection** — odłączenie sieci, restart i przerwanie zapisu;
7. **security** — błędny podpis, hash, UID, policy i uprawnienia;
8. **soak/performance** — długi czas, reconnect i presja buforów.

## 18.2. Macierz testów funkcjonalnych

| ID   | Test                        | Procedura skrócona                         | Oczekiwany wynik                                                                    |                                         Stan |
| ---- | --------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------- | -------------------------------------------: |
| T-01 | Start lokalny bez Ethernetu | uruchom bez linku                          | usługi lokalne działają, TLS odroczony                                              |                                Zweryfikowane |
| T-02 | DHCP i TLS                  | podłącz link                               | adres DHCP, DNS, TLS verify OK                                                      |                                Zweryfikowane |
| T-03 | MQTT                        | poczekaj na CONNECT/SUBACK                 | status/telemetry i subskrypcje                                                      |                                Zweryfikowane |
| T-04 | Reconnect Ethernet          | odłącz i podłącz kabel                     | sesja wraca bez resetu ręcznego                                                     |                                Zweryfikowane |
| T-05 | Automatyczny provisioning   | czysty credential store + UID allowlist    | certyfikat unikalny i stan PROVISIONED                                              |                                Zweryfikowane |
| T-06 | Odrzucony UID               | UID nieobecny/disabled                     | hook odrzuca RegisterThing                                                          |       Do powtórzenia w izolowanym środowisku |
| T-07 | Shadow desired              | zmień konfigurację w UI                    | STM stosuje i publikuje reported                                                    |                                Zweryfikowane |
| T-08 | Konfiguracja po restarcie   | restart po applied                         | wersja i wartości zachowane                                                         |                                Zweryfikowane |
| T-09 | Konfiguracja offline        | ustaw desired przy offline                 | zastosowana po reconnect                                                            |                                Zweryfikowane |
| T-10 | Telemetria                  | obserwuj UI/ingest                         | świeży pomiar ADC z validity                                                        |                                Zweryfikowane |
| T-11 | Alarm i PUBACK              | wygeneruj zdarzenie                        | backend odbiera; journal potwierdzony                                               |                  Zweryfikowane funkcjonalnie |
| T-12 | Tryb interakcji             | start na ograniczony czas                  | krótszy interwał, auto-expiry                                                       |                                Zweryfikowane |
| T-13 | Job validate-only           | utwórz dokument bez download               | SUCCEEDED/validated                                                                 |                                Zweryfikowane |
| T-14 | Pobranie 21 B               | Job z S3 URL i SHA                         | STAGED, hash verified                                                               |                                Zweryfikowane |
| T-15 | Długi URL                   | presigned URL >1024                        | downloader akceptuje do 2048                                                        |                                Zweryfikowane |
| T-16 | Błędny SHA                  | zmień oczekiwany hash                      | FAILED/hash mismatch                                                                |                       Wymagane jako regresja |
| T-17 | Restart po stagingu         | restart/power cycle                        | READY i rozmiar pozostają                                                           |                                Zweryfikowane |
| T-18 | OTA podpisane               | Job z poprawnym OTA3                       | trial, healthy, SUCCEEDED                                                           |                                Zweryfikowane |
| T-19 | Błędny podpis               | uszkodź podpis                             | brak instalacji, FAILED                                                             |        Wymagane jako regresja bezpieczeństwa |
| T-20 | Anti-rollback               | wyślij niższą wersję                       | odrzucenie przed instalacją                                                         |   Zaimplementowane; wymaga kampanii testowej |
| T-21 | Rollback                    | obraz bez health confirm                   | po 3 startach powrót                                                                | Zaimplementowane; narzędzie testowe istnieje |
| T-22 | API permissions             | viewer próbuje OTA                         | 403                                                                                 |                                    Testy API |
| T-23 | Idempotencja Jobs           | powtórz callback/refresh                   | brak duplikatu awsJobId                                                             |                                    Testy API |
| T-24 | Trwały ingest workera       | API niedostępne, potem powrót              | kolejka zostaje opróżniona bez utraty                                               |                            Testy jednostkowe |
| T-25 | Dead-letter                 | trwałe 4xx lub limit retry                 | rekord widoczny i możliwy do ponowienia                                             |                    Testy API i UI Playwright |
| T-26 | Timeout obecności           | brak heartbeat/telemetrii                  | niezależne przejście do OFFLINE                                                     |                                    Testy API |
| T-27 | Sesje równoległe            | dwa konteksty przeglądarki i mockowane API | UI bezpiecznie reaguje na expiry jednej sesji; backend sprawdzają testy AuthService |                  Test UI i testy AuthService |
| T-28 | Responsywność i WCAG        | 390×844, jasny/ciemny, axe-core            | brak overflow i naruszeń WCAG AA                                                    |                          Testy UI Playwright |
| T-29 | Pełny test systemowy        | emulator → MQTT → worker → API → DB        | dane dostępne po autoryzowanym REST                                                 |                                Zweryfikowane |

## 18.3. Wyniki testów aplikacji

Bieżący zestaw po aktualizacji z 28 sierpnia 2026 r.:

- 25 plików testów jednostkowych/integracyjnych;
- 146/146 testów Vitest zaliczonych;
- 13/13 scenariuszy przeglądarkowych Playwright z mockowanym API zaliczonych;
- audyt axe-core obejmujący WCAG 2 A/AA, 2.1 A/AA i 2.2 A/AA zakończony bez naruszeń dla głównych widoków;
- test mobilny 390×844 dla wszystkich głównych tras, jasnego i ciemnego motywu oraz kontroli poziomego overflow;
- typecheck API, worker i Vue zakończony poprawnie;
- ESLint i Prettier zakończone poprawnie;
- pełny build API, workera i frontendu zakończony poprawnie;
- izolowany test systemowy Docker zakończony wynikiem `SYSTEM TEST PASSED`;
- GitHub Actions obejmujące testy UI Playwright zakończone statusem `success`.

Test systemowy tworzy własny PostgreSQL, lokalny broker MQTT, migracje, API, worker i emulator urządzenia. Publikuje status i telemetrię przez wersjonowany kontrakt topiców, a następnie wykonuje autoryzowany odczyt z API i potwierdza zapis w PostgreSQL. Testy przeglądarkowe korzystają z kontrolowanych odpowiedzi API i obejmują między innymi brak danych demonstracyjnych na ekranie logowania, nawigację klawiaturą, lazy loading wykresu, reakcję UI na wygaśnięcie sesji, awarię AWS z retry, mobilną responsywność i obsługę DLQ. Dodatkowo wykonano test lokalny UI i API z fizycznym STM, bez automatycznego logowania do konsoli AWS.

## 18.4. Build firmware

Release firmware kompilował się poprawnie. Ostatni zapamiętany raport rozmiaru:

```text
text ≈ 329 716 B
data ≈ 224 B
bss  ≈ 364 224 B
```

Wartości należy odświeżyć przy finalnym tagu pracy. Kryterium rozmiaru: signed payload musi mieścić się w primary slot minus 1024-bajtowy nagłówek.

## 18.5. Dowód provisioning

Zaobserwowano:

- `PROVISIONING: state=PROVISIONED`;
- `FLEET: credentialStore=PROVISIONED automatic=ready`;
- `TLS: credential source=unique fleet certificate`;
- atrybuty Thing zawierające `hardwareUid`, `serialNumber`, `provisioningMode=AUTO_FLEET`;
- indywidualny certyfikat przypięty do Thing;
- claim odpięty od Thing i pozostawiony tylko z claim policy.

## 18.6. Dowód pobrania pliku

Job testowy:

- rozmiar artefaktu: 21 B;
- HTTPS certificate verified;
- response accepted;
- liczba odebranych bajtów zgodna;
- SHA-256 verified;
- stan staging `READY`;
- AWS execution `SUCCEEDED`;
- szczegóły `phase=STAGED`, `detail=artifact_staged`;
- rozmiar przetrwał restart i odtworzenie sieci.

## 18.7. Dowód pełnego OTA wersji 5

Zweryfikowany pakiet:

| Pole            | Wartość                                                            |
| --------------- | ------------------------------------------------------------------ |
| format          | OTA3                                                               |
| image version   | 5                                                                  |
| payload         | 329 948 B                                                          |
| package         | 330 972 B                                                          |
| package SHA-256 | `8152800e98a53c63e7725610f0f70e81545de4efd2233b481641dd7265aae3ac` |
| payload SHA-256 | `5a3dcc9fd03cf1a79c57f0166f07e4e4be73b0ad2254239b732437361272f753` |
| signature       | poprawnie zweryfikowany ECDSA P-256                                |
| AWS Job         | zakończony `SUCCEEDED`                                             |
| końcowa faza    | `HEALTHY`                                                          |
| szczegół        | `image_confirmed`                                                  |

Zaobserwowana ścieżka:

```text
STARTING → DOWNLOADING → VERIFYING → STAGED
→ REBOOTING → TRIAL → HEALTHY → SUCCEEDED
```

Po aktualizacji pojawiła się świeża telemetria z nowego obrazu, w tym temperatura około 35°C i napięcie około 3,319 V.

## 18.8. Testy odporności wymagane przed produkcją

Należy wykonać zautomatyzowaną kampanię:

- setki restartów w każdej fazie credential/config/OTA journal;
- zanik zasilania podczas kasowania i programowania każdego sektora;
- uszkodzenie pojedynczego bitu nagłówka, payloadu, CRC i podpisu;
- błędny/wygaśnięty certyfikat i niewiarygodny czas;
- DNS timeout, TCP reset, TLS alert i HTTP truncation;
- duplikaty QoS 1 i odpowiedzi Jobs;
- brak PUBACK;
- maksymalny rozmiar pakietu;
- pełna kolejka logów i zdarzeń;
- co najmniej 72-godzinny soak z cyklicznym link loss;
- test downgrade i key rotation.

# 19. Uruchomienie środowiska testowego

## 19.1. Zasady dotyczące sekretów

Do repozytorium nie wolno dodawać:

- `.env`;
- prywatnych kluczy urządzenia, claim ani backendu;
- prywatnego klucza podpisującego firmware;
- wygenerowanych plików zawierających ownership token;
- presigned URL;
- plików nagłówkowych z realnymi certyfikatami lub lokalną konfiguracją;
- profili AWS i cache poświadczeń;
- dumpów Flash zawierających klucze.

Dokumentacja posługuje się nazwami zmiennych i placeholderami. Sekrety nie są potrzebne do zrozumienia architektury.

## 19.2. Wymagania

### Sprzęt

- STM32H753ZI/Nucleo lub zgodna płytka;
- ST-LINK;
- Ethernet;
- USB/UART do logów;
- komputer z STM32CubeIDE i Node.js w wersji wspieranej przez projekt.

### Usługi

- AWS IoT Core w jednym, jawnie ustawionym regionie;
- Thing/Fleet Provisioning stack;
- S3 bucket dla pakietów;
- profil lub rola IAM backendu;
- PostgreSQL;
- porty aplikacji lokalnej.

## 19.3. Konfiguracja aplikacji

W `.env` należy ustawić co najmniej:

```dotenv
NODE_ENV=development
APP_DATA_MODE=prisma

API_PORT=3000
FRONTEND_ORIGIN=http://localhost:5173
VITE_API_URL=http://localhost:3000/api
VITE_REALTIME_URL=http://localhost:3000/realtime

JWT_ACCESS_SECRET=<unikalny-sekret>
JWT_REFRESH_SECRET=<inny-unikalny-sekret>
COOKIE_SECURE=false

AWS_IOT_REGION=eu-north-1
AWS_IOT_ENDPOINT=<account-specific-ats-endpoint>
AWS_IOT_CLIENT_ID=iot-manager-worker-dev
AWS_IOT_TOPIC_PREFIX=iot/v1/dev/devices
AWS_IOT_CERT_PATH=<ścieżka-do-certyfikatu-backendu>
AWS_IOT_KEY_PATH=<ścieżka-do-prywatnego-klucza-backendu>
AWS_IOT_CA_PATH=<ścieżka-do-AmazonRootCA1>
AWS_IOT_RECONNECT_MS=3000

IOT_INGEST_URL=http://localhost:3000/api/iot-ingest/messages
IOT_INGEST_SECRET=<unikalny-sekret-wewnętrzny>
API_INTERNAL_URL=http://localhost:3000/api

DATABASE_URL=postgresql://<user>:<password>@127.0.0.1:<port>/<db>?schema=public
AWS_S3_FIRMWARE_BUCKET=<bucket>
```

Nie wolno łączyć wartości `API_INTERNAL_URL` z komendą PowerShell ani łamać jej na przypadkowe linie. Każdy wpis ma być jedną parą `KEY=value`.

## 19.4. Baza danych

Nowe środowisko oraz CI używają wersjonowanych migracji:

```powershell
npm install
npm run prisma:generate
npm run prisma:migrate:deploy
```

`prisma db push --accept-data-loss` może być użyte wyłącznie świadomie w jednorazowym środowisku laboratoryjnym. Istniejąca baza utworzona wcześniej przez `db push` wymaga porównania ze schematem, backupu i jednorazowego oznaczenia zgodnej migracji bazowej przez `prisma migrate resolve`. Produkcyjne wdrożenie wykonuje backup bezpośrednio przed migracją i nie uruchamia API, jeżeli krok migracji zakończył się błędem.

Jeśli Prisma nie może podmienić `query_engine-windows.dll.node`, zwykle proces Node korzysta z biblioteki. Należy zamknąć własne serwery developerskie w kontrolowany sposób, a następnie ponowić generate. Narzędzia automatyzujące projekt nie powinny zabijać procesów użytkownika bez wyraźnego polecenia.

## 19.5. Uruchomienie

Zależnie od skryptów repozytorium:

```powershell
npm run dev
```

Oczekiwane:

- API nasłuchuje na `http://localhost:3000/api`;
- frontend na `http://localhost:5173`;
- worker raportuje MQTT connected;
- worker nie wpada w pętlę `connection closed/reconnecting`;
- baza jest dostępna;
- przeglądarka pokazuje stronę logowania lub dashboard.

Pełny lokalny test bez AWS uruchamia:

```powershell
npm run test:system
```

Profil produkcyjny wykorzystuje `docker-compose.production.yml`, Nginx z HTTPS, `COOKIE_SECURE=true`, HTTPS origin oraz osobny krok `prisma migrate deploy`. Przed startem należy uzupełnić wyłącznie wartości środowiskowe i montowane sekrety; repozytorium zawiera `.env.production.example` bez realnych poświadczeń.

Pętla reconnect workera zwykle oznacza:

- błędny certyfikat/klucz pary backendu;
- certyfikat nieaktywny;
- brak/wadliwa IoT policy;
- duplikat client ID;
- zły endpoint/region;
- brak dostępu do pliku;
- pomylony certyfikat claim z certyfikatem backendu.

## 19.6. Build i flash STM

1. Otworzyć projekt `inzynierkastm`.
2. Wybrać konfigurację Release.
3. Sprawdzić, że pliki lokalne z certyfikatami i configiem istnieją, ale nie są staged.
4. Zbudować aplikację.
5. Zbudować bootloader, jeśli zmienił się layout/trust/boot.
6. Wgrać odpowiedni obraz przez ST-LINK.
7. Otworzyć UART w PuTTY z parametrami projektu.
8. Podłączyć Ethernet.
9. Sprawdzić pełny log od boot do MQTT.

Brak fizycznego przycisku reset można zastąpić:

- kontrolowanym restartem z debuggera/STM32CubeProgrammer;
- krótkim odłączeniem i ponownym podłączeniem zasilania;
- komendą system reset, jeśli udostępniona w bezpiecznym trybie serwisowym.

Odłączenie USB zamyka PuTTY, ale nie musi wyłączać płytki, jeśli ma inne zasilanie. Do testu persistence należy ponownie otworzyć UART i analizować log kolejnego startu.

## 19.7. Checklista prawidłowego startu

```text
BOOT: program start
TIME: RTC initialized / synchronized
OTA: boot state consistent
PROVISIONING: state=PROVISIONED
FLEET: credentialStore=PROVISIONED
NET: Ethernet link UP
DHCP: address acquired
TLS: credential source=unique fleet certificate
TLS: certificate verify OK
MQTT: CONNECT OK
MQTT: base subscriptions OK
MQTT: AWS Jobs init OK
Shadow: get/reported synchronized
Telemetry: PUBLISH OK
```

# 20. Procedury operacyjne

## 20.1. Dodanie nowego urządzenia

1. Odczytać UID z kontrolowanego logu produkcyjnego.
2. Dodać rekord allowlisty z `enabled=true` i oczekiwaną nazwą.
3. Wgrać obraz fabryczny z claim credential.
4. Uruchomić z siecią i wiarygodnym czasem.
5. Obserwować state machine.
6. Potwierdzić w AWS indywidualny certyfikat i atrybuty.
7. Potwierdzić, że claim nie jest przypięty do Thing.
8. Potwierdzić połączenie unikalnym certyfikatem.
9. Potwierdzić, że backend utworzył urządzenie w stanie `UNASSIGNED`; dostęp administratora systemowego nie oznacza własności.
10. Administrator generuje jednorazowe zaproszenie do konta. Użytkownik otwiera link, potwierdza zaproszony adres e-mail i sam ustawia hasło; w bazie pozostaje wyłącznie hash wykorzystanego tokena.
11. Po utworzeniu konta wygenerować jednorazowy token przypisania urządzenia i przekazać go bezpiecznym kanałem.
12. Użytkownik po zalogowaniu podaje token, numer seryjny oraz sprzętowy UID.
13. Backend rezerwuje przejęcie dla tego konta i wysyła do urządzenia komendę `provisioning.apply`.
14. Po odpowiedzi `ACKED` utworzyć przypisanie `OWNER`; odpowiedź `FAILED`, timeout albo unieważnienie tokena nie mogą nadać własności.
15. Zarchiwizować dowód provisioning i przypisania bez prywatnych danych oraz sekretów.

## 20.2. Zarządzanie dostępem do urządzenia

Właściciel urządzenia oraz administrator systemu mogą wskazać istniejące konto przez dokładny adres e-mail i nadać mu rolę `OWNER`, `TECHNICIAN`, `OPERATOR` albo `VIEWER`. Zmiana roli oraz odebranie dostępu są rejestrowane w dzienniku zdarzeń urządzenia. Walidacja po stronie API blokuje usunięcie lub degradację ostatniego właściciela. Trwające przejęcie tokenem blokuje równoległe ręczne przypisanie, dzięki czemu wynik nie zależy od kolejności równoczesnych żądań.

## 20.3. Zmiana konfiguracji

1. Operator otwiera konfigurację urządzenia.
2. Aplikacja pobiera desired/reported i aktualną wersję.
3. Backend waliduje DTO i uprawnienia.
4. Backend publikuje named Shadow update desired.
5. UI pokazuje `pending`.
6. Firmware pobiera delta/full document.
7. Firmware waliduje i zapisuje konfigurację.
8. Firmware publikuje reported.
9. Worker przekazuje dokument do API.
10. UI pokazuje `synchronized`.

Timeout nie oznacza automatycznie utraty desired — urządzenie może być offline. Aplikacja powinna rozróżniać `pending/offline`, `rejected` i `broker unavailable`.

## 20.4. Uruchomienie trybu serwisowego

1. Sprawdzić rolę operatora.
2. Wybrać ograniczony czas.
3. Wysłać `interaction.start`.
4. Poczekać na `cmd/result`.
5. Potwierdzić aktywny stan i deadline.
6. Wykonać diagnostykę.
7. Zakończyć ręcznie albo poczekać na auto-expiry.
8. Potwierdzić powrót do normalnej częstotliwości.

## 20.5. Publikacja firmware

1. Zbudować finalny Release.
2. Sprawdzić rozmiar względem slotu.
3. Nadać nową monotoniczną wersję.
4. W izolowanym procesie utworzyć OTA3 i podpisać.
5. Zweryfikować pakiet niezależnym narzędziem.
6. Przekazać tylko podpisany pakiet do aplikacji.
7. Aplikacja sprawdza strukturę i podpis.
8. Wysłać pakiet do S3.
9. Utworzyć Job dla jednego urządzenia/canary.
10. Monitorować download, stage, reboot, trial i health.
11. Dopiero po sukcesie canary zwiększyć zakres wdrożenia.

## 20.6. Odzyskiwanie nieudanego OTA

- Jeśli download nie rozpoczął się — sprawdzić URL, IAM/S3, czas i DNS.
- Jeśli hash nie pasuje — nie ponawiać tego samego artefaktu bez zbadania pakietu.
- Jeśli podpis jest zły — traktować jako incydent integralności, nie wyłączać walidacji.
- Jeśli obraz nie potwierdzi health — pozwolić bootloaderowi wykonać rollback.
- Jeśli oba sloty są niepoprawne — użyć kontrolowanej procedury serwisowej przez ST-LINK zgodnie z polityką RDP.
- Zachować log bootloadera i AWS Job details.

## 20.7. Unieważnienie certyfikatu urządzenia

1. Zidentyfikować certyfikat przypięty do Thing.
2. Zablokować urządzenie w warstwie aplikacji.
3. Odłączyć policy/certyfikat według procedury.
4. Ustawić certyfikat jako inactive/revoked.
5. Zachować dowód incydentu.
6. Jeśli urządzenie jest zaufane fizycznie, przeprowadzić kontrolowaną reprovisioning/rotację.
7. Sprawdzić, czy przejęty certyfikat nie łączył się jako inny client ID — policy powinna to uniemożliwić.

## 20.8. Incydent claim certificate

To zdarzenie o szerszym zakresie:

1. natychmiast wyłączyć claim;
2. sprawdzić metryki CreateKeysAndCertificate/RegisterThing;
3. przejrzeć nowe Things i certyfikaty;
4. zablokować nienaturalne wpisy;
5. wygenerować nowy claim i ograniczoną policy;
6. zaktualizować obraz fabryczny;
7. rozważyć podział claim per partia;
8. urządzenia już provisioned nadal korzystają z indywidualnych certyfikatów i nie wymagają wspólnego claim do normalnej pracy.

# 21. Ocena gotowości i uczciwe ograniczenia

## 21.1. Co jest gotowe w zakresie pracy inżynierskiej

Rozwiązanie spełnia praktyczny zakres pracy:

- bezpieczna komunikacja z AWS;
- automatyczny provisioning;
- runtime identity i DHCP;
- telemetria;
- alarmy i diagnostyka;
- trwała konfiguracja przez Device Shadow;
- komendy i tryb interakcji;
- AWS Jobs;
- HTTPS i staging;
- pełny podpisany OTA;
- aplikacja webowa, API, worker i PostgreSQL;
- testy integracyjne i udokumentowany wynik.
- utrzymywane wersje Mbed TLS 3.6.7 i FreeRTOS 11.3.0;
- trwały bufor worker → API i administracyjny dead-letter;
- wersjonowane migracje, backup/restore i retencja;
- wielosesyjne uwierzytelnianie z rotacją refresh tokenu;
- responsywny frontend, WCAG AA i automatyczne testy UI Playwright;
- CI oraz izolowany test systemowy całego lokalnego łańcucha.

Jako praca inżynierska projekt jest rozbudowany ponad typowy minimalny zakres, ponieważ obejmuje zarówno embedded, chmurę, backend, frontend, bezpieczeństwo, odporność i aktualizacje.

## 21.2. Czy system jest produkcyjny

System jest **zaawansowanym, działającym prototypem produkcyjnym / implementation reference**, lecz bez dodatkowych działań nie powinien być opisywany jako w pełni gotowy do masowej produkcji i certyfikowanego wdrożenia.

Brakujące elementy produkcyjne:

| Priorytet | Element                                 | Powód                                                                       |
| --------- | --------------------------------------- | --------------------------------------------------------------------------- |
| P0        | fabryczna ochrona RDP/WRP/PCROP/debug   | ochrona bootloadera i kluczy przed odczytem/modyfikacją                     |
| P0        | proces kluczy w HSM/CI                  | prywatny klucz podpisujący nie może zależeć od jednego pliku operatorskiego |
| P0        | rotacja/revocation certyfikatów i claim | reakcja na incydent                                                         |
| P0        | testy power-cut/fault injection         | dowód odporności atomowych zapisów i swap                                   |
| P1        | secure element                          | większa odporność na fizyczną ekstrakcję klucza urządzenia                  |
| P1        | FreeRTOS MPU port                       | faktyczna izolacja tasków nieuprzywilejowanych                              |
| P1        | SBOM i CVE process                      | utrzymanie bezpieczeństwa po wdrożeniu                                      |
| P1        | rollout groups/canary/abort config      | bezpieczna skala aktualizacji                                               |
| P1        | monitoring i SLO                        | wykrywanie regresji floty                                                   |
| P1        | współdzielony rate limit                | limit logowania w RAM nie obejmuje wielu instancji API                      |
| P1        | koordynacja zadań okresowych            | przy wielu replikach potrzebny leader lock lub osobny scheduler             |
| P1        | odzyskiwanie konta i MFA                | pełny cykl życia konta operatorskiego                                       |
| P1        | test większej floty                     | dowód zachowania przy setkach równoczesnych urządzeń                        |
| P2        | FRAM/wear leveling                      | wysoka częstość zdarzeń i zapisów                                           |
| P2        | produkcyjne sensory z kalibracją        | wiarygodność wszystkich deklarowanych metryk                                |

## 21.3. Rzeczy statyczne wymagające parametryzacji

Audyt wskazuje, że następujące wartości muszą być środowiskowe lub fabryczne, a nie uniwersalnie zaszyte:

- region i endpoint AWS;
- prefiks tematów/environment;
- nazwa named Shadow;
- claim certificate i private key obrazu fabrycznego;
- publiczny root CA;
- publiczny trust anchor firmware;
- prefiks Thing/client ID;
- NTP servers;
- progi pomiarowe;
- interwały i limity;
- layout Flash powiązany z konkretnym MCU/linkerem;
- docelowy hardware ID pakietu;
- polityka anti-rollback;
- tryb self-test/debug;
- konfiguracja RDP/WRP/PCROP.

Parametryzacja nie oznacza przeniesienia sekretu do zwykłego `.env` na STM. Część wartości jest parametrem build/factory, część konfiguracją Shadow, a część niezmiennym elementem łańcucha zaufania.

## 21.4. Czego nie deklarować

Bez dodatkowego dowodu nie należy pisać:

- „system jest niemożliwy do zhakowania”;
- „UID gwarantuje niepodrabialność”;
- „TLS zabezpiecza firmware bez podpisu”;
- „CRC jest mechanizmem kryptograficznym”;
- „QoS 1 gwarantuje dokładnie jedno dostarczenie”;
- „MPU całkowicie izoluje taski”;
- „RDP jest włączone”, jeżeli nie zweryfikowano option bytes;
- „pełna zgodność produkcyjna” wyłącznie na podstawie aktualnego numeru wersji bibliotek, bez SBOM i procesu CVE;
- „brak kosztów AWS”, ponieważ zależą od użycia, retencji i regionu.

# 22. Dalsze prace

## 22.1. Krótkoterminowe

1. Automatyczne testy błędnego podpisu, hash i downgrade na fizycznym STM.
2. Kampania restart/power-cut dla dual-slot i OTA swap.
3. Produkcyjny profil logowania i centralna retencja logów.
4. Pipeline CI budujący także bootloader, pakiet OTA i raport SBOM.
5. Canary deployment, rollout groups i alarmy Jobs.
6. Współdzielony rate limit, np. Redis, dla wielu instancji API.
7. Leader lock lub osobny scheduler dla retencji, timeoutów i utrzymania certyfikatów.
8. Odzyskiwanie hasła, MFA i procedura administracyjnego unieważniania sesji.
9. Test obciążeniowy API, bazy, MQTT ingest i realtime dla większej floty.

## 22.2. Średnioterminowe

1. Secure element dla indywidualnego klucza.
2. Podpisywanie w HSM/KMS-compatible signing service albo izolowanym systemie CI.
3. Rotacja trust anchor z dwoma aktywnymi kluczami przejściowymi.
4. FreeRTOS MPU port i podział tasków uprzywilejowanych.
5. Device Defender audit i zachowania floty.
6. Automatyczny cert rotation Job.
7. Zewnętrzne sensory z kalibracją i health monitoringiem.
8. Automatyczna kwarantanna i procedura odzyskania uszkodzonego pliku bufora workera.

## 22.3. Długoterminowe i badawcze

- formalna analiza maszyny stanów OTA;
- model checking scenariuszy power loss;
- measured boot/remote attestation;
- kwantyfikacja zużycia Flash;
- adaptacyjna telemetria sterowana anomaliami;
- kompresja binarna CBOR przy dużej flocie;
- porównanie AWS Jobs z SUIT manifest;
- eksperymentalna analiza koszt–niezawodność dla QoS i interwałów;
- aktualizacje delta z zachowaniem podpisu i rollbacku;
- redundancja regionu/cloud-agnostic adapter.

# 23. Wnioski

Projekt pokazuje, że bezpieczne zdalne zarządzanie STM32H753 wymaga współpracy wielu mechanizmów, z których żaden samodzielnie nie rozwiązuje całego problemu. MQTT zapewnia lekki kanał danych, Device Shadow trwałą synchronizację konfiguracji, Jobs kontrolę operacji długotrwałych, HTTPS transfer plików, Fleet Provisioning cykl tożsamości, a bootloader i podpis cyfrowy tworzą niezależną granicę zaufania dla firmware.

Najważniejszym osiągnięciem nie jest pojedyncze „połączenie z AWS”, lecz kompletna obsługa stanów pośrednich i awarii: urządzenie działa lokalnie bez sieci, odtwarza połączenie po link loss, nie traci zatwierdzonej konfiguracji, zachowuje krytyczne alarmy, nie akceptuje częściowego credential store, weryfikuje artefakt po zapisie, uruchamia obraz próbnie i wraca do poprzedniego, jeśli nowa wersja nie potwierdzi zdrowia.

Aplikacja dopełnia firmware: kontroluje użytkowników i role, przechowuje historię, oddziela data plane od control plane, prezentuje Shadow i Jobs oraz nie przejmuje prywatnego klucza podpisującego. Dzięki temu rozwiązanie jest spójną platformą, a nie zbiorem niezależnych demonstracji.

Praca spełnia zadania APD i posiada mocny komponent praktyczny. Jej najważniejszą wartością naukowo-inżynierską jest świadome rozdzielenie: tożsamości, stanu, strumienia danych, operacji serwisowej, integralności transportu, autentyczności obrazu i odzyskiwania. Dalsze kroki dotyczą przede wszystkim produkcyjnego procesu bezpieczeństwa i dowodów odporności, a nie braku podstawowych funkcjonalności.

# 24. Glosariusz

| Pojęcie            | Znaczenie                                                 |
| ------------------ | --------------------------------------------------------- |
| ATS endpoint       | AWS IoT endpoint z nowym modelem uwierzytelniania TLS     |
| Claim certificate  | wspólne, ograniczone poświadczenie bootstrap              |
| Credential store   | trwały magazyn certyfikatu i prywatnego klucza urządzenia |
| Device Shadow      | dokument desired/reported reprezentujący stan urządzenia  |
| Fleet Provisioning | automatyczne utworzenie indywidualnej tożsamości i Thing  |
| Hook               | funkcja weryfikująca żądanie przed rejestracją            |
| IoT Job            | kontrolowana operacja z dokumentem, statusem i historią   |
| mTLS               | TLS ze wzajemnym uwierzytelnieniem klienta i serwera      |
| OTA                | aktualizacja oprogramowania przez sieć                    |
| PUBACK             | potwierdzenie publikacji MQTT QoS 1                       |
| QoS                | poziom gwarancji dostarczenia MQTT                        |
| RDP                | Readout Protection STM32                                  |
| Reported           | stan faktycznie zastosowany przez urządzenie              |
| Desired            | stan żądany przez operatora/chmurę                        |
| Rollback           | automatyczne przywrócenie poprzedniego obrazu             |
| Secure bootstrap   | kontrolowane uzyskanie pierwszej zaufanej tożsamości      |
| Staging            | obszar przyjęcia i weryfikacji artefaktu przed instalacją |
| Thing              | logiczna reprezentacja urządzenia w AWS IoT               |
| Trial boot         | próbne uruchomienie nowej wersji wymagające potwierdzenia |
| UID                | unikalny identyfikator sprzętowy mikrokontrolera          |
| Wear leveling      | rozkład zapisów ograniczający zużycie pamięci             |

# 25. Bibliografia i źródła

Data ostatniej weryfikacji źródeł online: **30 lipca 2026 r.**

## 25.1. AWS

1. AWS, _AWS IoT Device Shadow service_, https://docs.aws.amazon.com/iot/latest/developerguide/iot-device-shadows.html
2. AWS, _Device Shadow document_, https://docs.aws.amazon.com/iot/latest/developerguide/device-shadow-document.html
3. AWS, _Device communication with shadows_, https://docs.aws.amazon.com/iot/latest/developerguide/device-shadow-comms-device.html
4. AWS, _Fleet provisioning by trusted user / claim_, https://docs.aws.amazon.com/iot/latest/developerguide/provision-wo-cert.html
5. AWS, _Pre-provisioning hooks_, https://docs.aws.amazon.com/iot/latest/developerguide/pre-provisioning-hook.html
6. AWS, _Device provisioning choices_, https://docs.aws.amazon.com/iot/latest/developerguide/iot-provision.html
7. AWS, _AWS IoT Jobs workflow_, https://docs.aws.amazon.com/iot/latest/developerguide/jobs-workflow-jobs-online.html
8. AWS, _Device workflow for Jobs_, https://docs.aws.amazon.com/iot/latest/developerguide/jobs-workflow-device-online.html
9. AWS, _Jobs MQTT API_, https://docs.aws.amazon.com/iot/latest/developerguide/jobs-mqtt-api.html
10. AWS, _What is AWS IoT Jobs_, https://docs.aws.amazon.com/iot/latest/developerguide/jobs-what-is.html
11. AWS, _Thing policy variables_, https://docs.aws.amazon.com/iot/latest/developerguide/thing-policy-variables.html
12. AWS, _AWS IoT security best practices_, https://docs.aws.amazon.com/iot/latest/developerguide/security-best-practices.html
13. AWS, _Security in AWS IoT_, https://docs.aws.amazon.com/iot/latest/developerguide/iot-security.html
14. AWS, _Device Defender audit checks_, https://docs.aws.amazon.com/iot-device-defender/latest/devguide/device-defender-audit-checks.html
15. AWS, _AWS IoT Core pricing_, https://aws.amazon.com/iot-core/pricing/
16. AWS, _Amazon DynamoDB pricing_, https://aws.amazon.com/dynamodb/pricing/
17. AWS, _AWS Lambda pricing_, https://aws.amazon.com/lambda/pricing/
18. AWS, _Amazon S3 pricing_, https://aws.amazon.com/s3/pricing/
19. AWS, _Amazon CloudWatch pricing_, https://aws.amazon.com/cloudwatch/pricing/

## 25.2. Standardy i bezpieczeństwo

20. NIST, _NISTIR 8259A: IoT Device Cybersecurity Capability Core Baseline_, https://csrc.nist.gov/pubs/ir/8259/a/final
21. NIST, _SP 800-193: Platform Firmware Resiliency Guidelines_, https://csrc.nist.gov/pubs/sp/800/193/final
22. OASIS, _MQTT Version 5.0_, https://docs.oasis-open.org/mqtt/mqtt/v5.0/mqtt-v5.0.html
23. IETF, _RFC 5246: The Transport Layer Security Protocol Version 1.2_, https://www.rfc-editor.org/info/rfc5246
24. IETF, _RFC 9019: A Firmware Update Architecture for Internet of Things_, https://www.rfc-editor.org/info/rfc9019

## 25.3. Platforma i oprogramowanie

25. STMicroelectronics, _STM32H753xI datasheet_, https://www.st.com/resource/en/datasheet/stm32h753zi.pdf
26. Mbed TLS, _Official releases_, https://github.com/Mbed-TLS/mbedtls/releases
27. TrustedFirmware.org, _Mbed TLS 3.6.0 LTS_, https://www.trustedfirmware.org/blog/mbed-tls-3-6-0-lts
28. FreeRTOS, _Long Term Support libraries_, https://freertos.org/Documentation/03-Libraries/01-Library-overview/03-LTS-libraries/01-LTS-libraries
29. FreeRTOS, _Security overview_, https://www.freertos.org/Security/01-Security-overview
30. FreeRTOS, _MPU memory protection_, https://www.freertos.org/Security/04-FreeRTOS-MPU-memory-protection-unit

## 25.4. Rozwiązania alternatywne

31. Microsoft, _IoT Hub device management overview_, https://learn.microsoft.com/en-us/azure/iot-hub/iot-hub-device-management-overview
32. Microsoft, _Device twins_, https://learn.microsoft.com/en-us/azure/iot-hub/iot-hub-devguide-device-twins
33. ThingsBoard, _OTA updates_, https://thingsboard.io/docs/user-guide/ota-updates/
34. Eclipse Foundation, _Eclipse hawkBit_, https://hawkbit.eclipse.dev/

# Dodatek A. Katalog modułów STM32

| Moduł                   | Publiczna odpowiedzialność / najważniejszy interfejs                             |
| ----------------------- | -------------------------------------------------------------------------------- |
| `aws_jobs`              | inicjalizacja subskrypcji Jobs, start-next, obsługa job document i update status |
| `credential_store`      | load, stage pending, commit provisioned, clear/recover dual-slot                 |
| `device_config`         | load defaults/Flash, validate, apply, persist i serializacja reported            |
| `device_identity`       | hardware UID, Thing name, client ID, derived MAC                                 |
| `fleet_provisioning`    | state machine CreateKeysAndCertificate/RegisterThing                             |
| `flash_staging`         | begin/write/finalize/verify/status                                               |
| `firmware_authenticity` | SHA-256, ECDSA verify i trust anchor                                             |
| `https_downloader`      | start, poll/step, cancel, result i retry                                         |
| `iot_events`            | enqueue, durable journal, publish, PUBACK i suppression                          |
| `mqtt_topics`           | budowa tematów z runtime Thing i rozpoznawanie topiców                           |
| `ota_control`           | trwały journal stanu aktualizacji                                                |
| `ota_image`             | parser i walidacja nagłówka OTA3                                                 |
| `ota_layout`            | adresy slotów, rozmiary i compile-time assertions                                |
| `ota_manager`           | korelacja Job, staging, reboot i health report                                   |
| `sensor_manager`        | inicjalizacja ADC i snapshot z validity                                          |
| `security_posture`      | raport RDP/debug/MPU/library profile                                             |
| `system_time`           | RTC, SNTP, valid/holdover i timestamp                                            |
| `system_watchdog`       | IWDG, task heartbeats i supervisor                                               |
| `tls_client`            | DNS/TCP/TLS/MQTT, Shadow routing i główna obsługa sesji                          |
| `debug_logger`          | nieblokująca kolejka UART, poziomy i drop counter                                |

# Dodatek B. Kontrakty payloadów

## B.1. Status

```json
{
  "schemaVersion": 1,
  "deviceId": "thing-name",
  "online": true,
  "firmwareVersion": 5,
  "provisioningState": "PROVISIONED",
  "otaState": "CONFIRMED",
  "timeState": "SYNCED",
  "security": {
    "tls": true,
    "uniqueCertificate": true,
    "watchdog": true
  }
}
```

## B.2. Alert

```json
{
  "schemaVersion": 1,
  "eventId": "stable-id",
  "severity": "CRITICAL",
  "code": "OTA_ROLLBACK",
  "timestamp": "2026-07-30T12:00:00Z",
  "detail": "trial_not_confirmed",
  "occurrences": 1
}
```

## B.3. Diagnostics

```json
{
  "schemaVersion": 1,
  "level": "WARN",
  "component": "NETWORK",
  "code": "MQTT_RECONNECT",
  "timestamp": "2026-07-30T12:00:00Z",
  "count": 3,
  "suppressed": 12
}
```

## B.4. Job status details

```json
{
  "status": "IN_PROGRESS",
  "statusDetails": {
    "phase": "VERIFYING",
    "detail": "signature_check",
    "receivedBytes": "330972",
    "expectedBytes": "330972"
  },
  "expectedVersion": 7
}
```

# Dodatek C. Checklista przed commitem

## STM32

Commitować:

- `Core/Src` i `Core/Inc` bez plików z sekretami;
- `LWIP/Target` przy rzeczywistej zmianie sterownika;
- linker scripts;
- `Bootloader`;
- `tools/ota`;
- dokumentację;
- publiczny trust anchor i konfigurację algorytmów, jeśli nie zawierają prywatnego klucza.

Nie commitować:

- `.settings/language.settings.xml`;
- `.settings/stm32cubeide.project.prefs`, jeśli zmiana jest lokalna;
- `Debug/`, `Release/` i lokalnych artefaktów, chyba że polityka repo świadomie publikuje release asset;
- prywatnych certyfikatów i kluczy;
- lokalnego config header;
- dumpów Flash;
- prywatnego klucza podpisującego.

## Aplikacja

Commitować:

- źródła `apps/api`, `apps/worker`, `apps/web`;
- `prisma/schema.prisma` i migracje;
- testy;
- `infra/aws` bez sekretów;
- dokumentację;
- `.env.example` tylko z placeholderami.

Nie commitować:

- `.env`;
- `node_modules`;
- certyfikatów i kluczy;
- presigned URL;
- eksportów CloudShell z sekretami;
- lokalnych logów, coverage i plików IDE;
- artefaktów S3 pobranych do katalogu projektu, jeśli nie są świadomie wersjonowanymi fixture.

# Dodatek D. Definition of Done

Funkcja jest ukończona, gdy:

1. ma opisany cel i właściciela warstwy;
2. ma wersjonowany kontrakt wejścia/wyjścia;
3. waliduje rozmiar, typy i zakresy;
4. ma timeout;
5. ma określoną politykę retry i idempotencji;
6. ma zachowanie po restarcie/offline;
7. nie loguje sekretów;
8. jest objęta autoryzacją;
9. ma dowód testowy;
10. ma opis kosztu i ryzyka;
11. ma wskazane ograniczenia;
12. dokumentacja i kod są zgodne.
