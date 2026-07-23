# Konfiguracja STM32H753 przez AWS IoT Device Shadow

Stan: kontrakt `schemaVersion=1`, Named Shadow `config`.

## 1. Odpowiedzialności

Konfiguracja operacyjna korzysta z natywnego AWS IoT Device Shadow:

```text
Vue -> NestJS API -> Shadow state.desired
Shadow update/delta -> STM32 -> walidacja -> dual-slot Flash
STM32 -> Shadow state.reported
Shadow update/documents -> worker -> ingest API -> baza/Socket.IO -> Vue
```

- Shadow jest źródłem bieżącego stanu `desired/reported`.
- Flash jest źródłem konfiguracji faktycznie używanej po restarcie STM32.
- Baza aplikacji przechowuje historię, status synchronizacji i dane do UI.
- Telemetria, alarmy, diagnostyka, komendy i AWS Jobs pozostają na osobnych
  kanałach MQTT.

## 2. Topiki Named Shadow

Dla Thing `stm32h753zi-dev-01` i Shadow `config` używane są:

```text
$aws/things/stm32h753zi-dev-01/shadow/name/config/get
$aws/things/stm32h753zi-dev-01/shadow/name/config/get/accepted
$aws/things/stm32h753zi-dev-01/shadow/name/config/get/rejected
$aws/things/stm32h753zi-dev-01/shadow/name/config/update
$aws/things/stm32h753zi-dev-01/shadow/name/config/update/delta
$aws/things/stm32h753zi-dev-01/shadow/name/config/update/accepted
$aws/things/stm32h753zi-dev-01/shadow/name/config/update/rejected
$aws/things/stm32h753zi-dev-01/shadow/name/config/update/documents
```

STM32 nie stosuje bezpośrednio częściowego `delta`. Delta jest sygnałem do
pobrania kompletnego dokumentu przez `get`. Dzięki temu walidacja i atomowy zapis
zawsze operują na pełnej konfiguracji, niezależnie od liczby zmienionych pól.

## 3. Aktualizacja `desired`

API publikuje na `.../shadow/name/config/update`:

```json
{
  "state": {
    "desired": {
      "deviceId": "stm32h753zi-dev-01",
      "schemaVersion": 1,
      "configVersion": 8,
      "configuration": {
        "telemetry": {
          "frequencySeconds": 30,
          "enabledMetrics": ["temperature", "voltage", "current", "signal"]
        },
        "diagnostics": {
          "logLevel": "INFO",
          "maxMessageBytes": 512
        },
        "network": {
          "mqttKeepAliveSeconds": 60
        },
        "firmware": {
          "allowRollback": false
        }
      }
    }
  },
  "clientToken": "cfg-<uuid>"
}
```

Backend scala częściowe dane z REST do pełnej konfiguracji przed aktualizacją
Shadow. Żądanie HTTP kończy się statusem `202 Accepted` po brokerowym PUBACK. Nie
oczekuje synchronicznie na wykonanie operacji przez STM32. W UI konfiguracja
pozostaje `PENDING` do czasu pojawienia się pasującego `reported`.

## 4. Aktualizacja `reported`

Po uruchomieniu, zastosowaniu ustawień albo odrzuceniu żądania STM publikuje:

```json
{
  "state": {
    "reported": {
      "deviceId": "stm32h753zi-dev-01",
      "schemaVersion": 1,
      "requestVersion": 8,
      "configVersion": 8,
      "status": "APPLIED",
      "message": "Configuration applied",
      "uptimeMs": 42137,
      "configuration": {
        "telemetry": {
          "frequencySeconds": 30,
          "enabledMetrics": ["temperature", "voltage", "current", "signal"]
        },
        "diagnostics": {
          "logLevel": "INFO",
          "maxMessageBytes": 512
        },
        "network": {
          "mqttKeepAliveSeconds": 60
        },
        "firmware": {
          "allowRollback": false
        }
      }
    }
  },
  "clientToken": "stm32-config-8"
}
```

Worker subskrybuje `.../update/documents`. Pole `current.state.reported`
normalizuje do wewnętrznego kanału ingest `config/reported`, dzięki czemu logika
historii, zdarzeń i Socket.IO nie zależy od transportu AWS.

## 5. Walidacja

| Pole                   | Reguła                                    |
| ---------------------- | ----------------------------------------- |
| `schemaVersion`        | dokładnie `1`                             |
| `deviceId`             | zgodne z runtime Thing Name urządzenia    |
| `configVersion`        | nieujemna, monotoniczna liczba całkowita  |
| `frequencySeconds`     | `5..3600`                                 |
| `enabledMetrics`       | 1-5 unikalnych obsługiwanych metryk       |
| `logLevel`             | `ERROR`, `WARN`, `INFO`, `DEBUG`, `TRACE` |
| `maxMessageBytes`      | `64..4096`                                |
| `mqttKeepAliveSeconds` | `15..900`                                 |
| `allowRollback`        | wartość logiczna                          |

Backend waliduje formularz przed wysłaniem. Firmware ponawia walidację, ponieważ
wiadomość z chmury przekracza granicę zaufania.

## 6. Wersjonowanie i idempotencja

```text
configVersion > lokalna  -> walidacja, zapis Flash, APPLIED
configVersion = lokalna  -> APPLIED, jeżeli zawartość jest identyczna
configVersion = lokalna  -> REJECTED przy konflikcie zawartości
configVersion < lokalna  -> REJECTED jako wersja nieaktualna
błąd Flash               -> stary slot pozostaje aktywny, REJECTED
```

Wersja dokumentu Shadow jest logowana diagnostycznie. Wersją domenową używaną
przez aplikację i Flash pozostaje `configVersion`.

## 7. Trwały zapis STM32

Firmware używa dwóch ostatnich sektorów Bank 2:

| Slot | Adres        | Sektor           | Rozmiar |
| ---- | ------------ | ---------------- | ------- |
| A    | `0x081C0000` | Bank 2, sektor 6 | 128 KiB |
| B    | `0x081E0000` | Bank 2, sektor 7 | 128 KiB |

Rekord zawiera magic, wersję formatu, generację, konfigurację i CRC-32. Zapis
odbywa się do nieaktywnego slotu, jest weryfikowany po odczycie, a stan runtime
zmienia się dopiero po sukcesie. Utrata zasilania nie niszczy poprzedniego
poprawnego slotu.

## 8. Polityki AWS

Certyfikat urządzenia wymaga praw `Publish`, `Receive` i `Subscribe` ograniczonych
do:

```text
$aws/things/${iot:Connection.Thing.ThingName}/shadow/name/config/*
```

Polityka z `infra/aws/fleet-provisioning/cloudformation.yaml` zawiera ten zakres.
Po zmianie szablonu istniejący stos trzeba zaktualizować.

Certyfikat aplikacji/API nie może być współdzielonym certyfikatem claim. Powinien
mieć osobną politykę pozwalającą API publikować `.../update`, a workerowi
subskrybować i odbierać `.../update/documents`. Klucze prywatne, `.env`,
`aws_certs.h` oraz `aws_iot_config.h` nie mogą trafić do Git.

## 9. Konfiguracja aplikacji

```text
AWS_IOT_CONFIG_SHADOW_NAME=config
```

Domyślna wartość to `config`, dlatego zmienna jest potrzebna tylko przy świadomej
zmianie nazwy Shadow.

## 10. Oczekiwane logi STM32

```text
TLS BUILD: ... device_shadow_v1
MQTT: base subscriptions and Device Shadow OK
MQTT: PUBLISH $aws/things/<thing>/shadow/name/config/update
SHADOW CONFIG: get requested
SHADOW CONFIG: document received version=<n>
MQTT CONFIG: applied version=<n> telemetry=<n>s
SHADOW CONFIG: reported state accepted
```

Stare topiki aplikacyjne `config/desired` i `config/reported` nie są używane jako
transport produkcyjny. Nazwa `config/reported` pozostaje wyłącznie wewnętrznym
kontraktem worker -> ingest API.
