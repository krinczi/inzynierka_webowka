# Zarządzanie podpisanym OTA

Moduł aplikacji obsługuje dystrybucję pełnych pakietów OTA3 przygotowanych dla
bootloadera STM32H753. Aplikacja nie podpisuje firmware i nie ma dostępu do
prywatnego klucza wydawniczego.

## Przepływ

1. Proces release buduje i podpisuje plik `*.ota.bin` poza aplikacją.
2. Administrator przesyła plik przez `POST /api/firmware/upload`.
3. API sprawdza:
   - rozmiar slotu 512 KiB,
   - nagłówek i CRC-32 formatu OTA3,
   - identyfikator STM32H753 i tablicę wektorów,
   - SHA-256 payloadu,
   - podpis ECDSA-P256 zgodny z kluczem bootloadera.
4. Jeśli skonfigurowano `AWS_S3_FIRMWARE_BUCKET`, API zapisuje niezmienny
   pakiet w S3 wraz z checksumą obiektu. Bez S3 rekord otrzymuje stan
   `VALIDATED` i nie może zostać wdrożony.
5. Wybranie urządzenia i wydania tworzy AWS IoT Job przez control plane
   `CreateJob`. Dokument zawiera krótkotrwały presigned URL, kompletny SHA-256
   pakietu, rozmiar oraz monotoniczną wersję obrazu.
6. Widok Jobów pobiera stan wykonania przez `DescribeJobExecution` i prezentuje
   fazy pobierania, instalacji, trial boot, sukcesu, odrzucenia lub rollbacku.

Publikacja na zwykły topic `iot/.../jobs` nie jest używana do aktualizacji
firmware. STM32 odbiera zlecenie z reserved topics AWS IoT Jobs.

## Endpointy

| Metoda | Endpoint                     | Znaczenie                                               |
| ------ | ---------------------------- | ------------------------------------------------------- |
| `GET`  | `/api/firmware`              | Lista zweryfikowanych wydań i stan dystrybucji          |
| `GET`  | `/api/firmware/trust-anchor` | Algorytm i fingerprint publicznego klucza               |
| `POST` | `/api/firmware/upload`       | Multipart `file`; walidacja i opcjonalny upload S3      |
| `POST` | `/api/jobs`                  | Utworzenie joba z `type=FIRMWARE_UPDATE` i `firmwareId` |
| `POST` | `/api/jobs/{id}/refresh`     | Pobranie aktualnego stanu wykonania z AWS               |

Upload firmware wymaga roli systemowej `SYSTEM_ADMIN`. Utworzenie joba wymaga
co najmniej roli urządzenia `OWNER`, `TECHNICIAN` lub `OPERATOR`.

## Konfiguracja

```dotenv
AWS_IOT_REGION=eu-north-1
AWS_S3_FIRMWARE_BUCKET=example-firmware-bucket
OTA_FIRMWARE_PUBLIC_KEY_PATH=
```

`OTA_FIRMWARE_PUBLIC_KEY_PATH` jest opcjonalną ścieżką do publicznego klucza
P-256 PEM. Gdy pozostaje pusta, API używa publicznego klucza produktu
odpowiadającego aktualnemu bootloaderowi. Klucz prywatny nie może występować w
`.env`, repozytorium, kontenerze API ani formularzu aplikacji.

AWS SDK korzysta ze standardowego łańcucha poświadczeń IAM, np. roli zadania
ECS/EC2 albo lokalnego profilu AWS. Minimalny zakres uprawnień obejmuje:

- `s3:PutObject` dla prefiksu firmware wybranego bucketu,
- `iot:DescribeThing`,
- `iot:CreateJob`,
- `iot:DescribeJobExecution`.

Certyfikat MQTT API służy do komunikacji data-plane i nie zastępuje
poświadczeń IAM wymaganych przez `CreateJob`.

Po zmianie schematu na istniejącej lokalnej bazie:

```powershell
npm run prisma:generate
npm run prisma:push
```

Nowe kolumny są zgodne z rekordami historycznymi. Stare, ręcznie utworzone
wpisy firmware pozostają niewdrażalne, dopóki nie zostaną zastąpione poprawnym
podpisanym pakietem OTA3.

## Własności bezpieczeństwa

- Nazwa pliku nie wybiera adresu Flash ani dowolnego klucza S3.
- Klucz S3 zawiera wersję i fragment checksumy, dzięki czemu artefakt jest
  traktowany jako niezmienny.
- Ponowne użycie wersji dla innych bajtów jest odrzucane.
- Aplikacja sprawdza podpis przed uploadem, a STM32 sprawdza go ponownie przed
  instalacją i podczas bootowania.
- Job nie zawiera klucza prywatnego ani trwałych poświadczeń S3.
- Presigned URL jest ważny godzinę i nie jest zapisywany w bazie aplikacji.
- Anti-rollback po stronie API blokuje oczywisty downgrade, a ostateczną
  decyzję podejmuje bootloader na podstawie trwałego licznika wersji.

## Testy bez AWS

Testy jednostkowe generują tymczasową parę P-256 w pamięci i sprawdzają:

- poprawny podpisany pakiet,
- zmianę payloadu po podpisaniu,
- podpis wykonany obcym kluczem,
- rozróżnienie `VALIDATED` i `UPLOADED`,
- zakaz wdrażania pliku, którego nie ma w S3,
- dokument AWS IoT Job tworzony z metadanych zweryfikowanego wydania.

Nie wykonują uploadu do rzeczywistego bucketu ani nie tworzą jobów na koncie
AWS.
