# Protokół konfiguracji STM32H753 (`desired/reported`)

Stan: wersja kontraktu 1, zgodna z firmware STM32H753 i aplikacją IoT Manager.

## 1. Cel i zakres

Mechanizm służy do bezpiecznej, wersjonowanej zmiany konfiguracji urządzenia przez AWS IoT Core. Jest to własny kontrakt MQTT inspirowany wzorcem Device Shadow; nie korzysta z endpointów natywnego AWS Device Shadow.

```text
operator -> Vue -> NestJS API -> MQTT config/desired -> AWS IoT Core
AWS IoT Core -> STM32 -> walidacja -> zapis Flash -> zastosowanie
STM32 -> MQTT config/reported -> worker -> ingest API -> Socket.IO -> Vue
```

## 2. Topiki

```text
iot/{env}/devices/{deviceId}/config/desired
iot/{env}/devices/{deviceId}/config/reported
```

API publikuje `desired` z QoS 1 i flagą `retain`. Urządzenie odłączone w chwili zmiany dostaje ostatnią konfigurację po ponownej subskrypcji. STM publikuje `reported`, a worker przekazuje wiadomość do API.

## 3. Wiadomość `desired`

API zawsze wysyła pełną konfigurację. Częściowe dane występują wyłącznie na wejściu REST i są scalane w backendzie przed publikacją MQTT.

```json
{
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
```

`schemaVersion` wersjonuje format JSON. `configVersion` jest rosnącym numerem stanu żądanego dla konkretnego urządzenia.

## 4. Wiadomość `reported`

Po uruchomieniu, zastosowaniu konfiguracji, ponownym odebraniu tej samej wersji lub błędzie STM publikuje pełny stan faktycznie przechowywany w urządzeniu.

```json
{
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
```

- `requestVersion` identyfikuje żądanie, na które odpowiada urządzenie.
- `configVersion` oznacza wersję faktycznie zastosowaną w STM.
- `status` ma wartość `APPLIED` albo `REJECTED`.
- Przy odrzuceniu `configuration` i `configVersion` nadal opisują ostatni poprawny stan urządzenia.

Rozdzielenie `requestVersion` i `configVersion` pozwala obsłużyć konflikt, nieaktualną wiadomość oraz błąd zapisu Flash.

## 5. Walidacja

| Pole                   | Reguła                                                                             |
| ---------------------- | ---------------------------------------------------------------------------------- |
| `schemaVersion`        | dokładnie `1`                                                                      |
| `deviceId`             | zgodne z tożsamością firmware i topikiem                                           |
| `configVersion`        | liczba całkowita bez znaku; wersje mniejsze są odrzucane                           |
| `frequencySeconds`     | `5..3600`                                                                          |
| `enabledMetrics`       | 1-5 unikalnych wartości: `temperature`, `voltage`, `current`, `signal`, `humidity` |
| `logLevel`             | `ERROR`, `WARN`, `INFO`, `DEBUG`, `TRACE`                                          |
| `maxMessageBytes`      | `64..4096`                                                                         |
| `mqttKeepAliveSeconds` | `15..900`                                                                          |
| `allowRollback`        | wartość logiczna                                                                   |

Backend waliduje formularz przed publikacją. Firmware powtarza walidację, ponieważ MQTT jest granicą zaufania i urządzenie nie może polegać wyłącznie na aplikacji.

## 6. Semantyka wersji i idempotencja

```text
nowa wersja > bieżąca  -> walidacja, zapis do nieaktywnego slotu, APPLIED
wersja = bieżąca       -> APPLIED, jeżeli zawartość jest identyczna
wersja = bieżąca       -> REJECTED, jeżeli zawartość jest inna (conflict)
wersja < bieżąca       -> REJECTED (stale version)
błąd Flash             -> poprzednia konfiguracja pozostaje aktywna, REJECTED
```

Ponowienie MQTT QoS 1 nie powoduje kolejnego kasowania Flash, jeśli urządzenie ma już identyczną wersję i zawartość.

## 7. Trwały zapis w STM32H753

Firmware rezerwuje dwa ostatnie sektory Bank 2:

| Slot | Adres        | Sektor           | Rozmiar |
| ---- | ------------ | ---------------- | ------- |
| A    | `0x081C0000` | Bank 2, sektor 6 | 128 KiB |
| B    | `0x081E0000` | Bank 2, sektor 7 | 128 KiB |

Linker ogranicza obszar aplikacji do 1792 KiB, więc kod nie może wejść w sektory konfiguracji. Rekord ma 32 B (jeden Flash Word) i zawiera magic, wersję formatu, generację, konfigurację oraz CRC-32/IEEE.

Zapis przebiega następująco:

1. odczyt i walidacja obu slotów,
2. wybór poprawnego rekordu z najwyższą generacją,
3. skasowanie wyłącznie nieaktywnego sektora,
4. zapis jednego rekordu,
5. ponowny odczyt, CRC i porównanie bajtowe,
6. przełączenie konfiguracji runtime dopiero po poprawnej weryfikacji.

Utrata zasilania w krokach 3-5 pozostawia poprzedni slot bez zmian. Przy kolejnym starcie firmware wybiera ostatni poprawny rekord.

## 8. Zastosowanie ustawień

- `frequencySeconds` steruje cykliczną publikacją telemetrii od chwili ACK.
- `enabledMetrics` steruje polami umieszczanymi w payloadzie telemetrii.
- `mqttKeepAliveSeconds` jest używany przy następnym MQTT CONNECT; interwał PING jest równy połowie keep-alive.
- `logLevel` i `maxMessageBytes` są trwale przechowywanymi parametrami polityki diagnostycznej; pełne użycie nastąpi wraz z publikacją kanału `diagnostics` w firmware.
- `allowRollback` jest trwale przechowywane dla modułu aktualizacji/jobów.

## 9. Stan w aplikacji

Widok pokazuje wersję desired, wersję raportowaną, status `PENDING`/`APPLIED`/`REJECTED`, komunikat urządzenia i pełny reported JSON.

Po zapisie status przechodzi na `PENDING`. Worker odbiera `config/reported`, backend waliduje cały payload, zapisuje reported i metadane synchronizacji, emituje `iot.config.reported`, a frontend odświeża dane bez F5. Wynik tworzy zdarzenie `CONFIG_APPLIED` albo `CONFIG_REJECTED`.

Pola konfiguracji i synchronizacji są przechowywane w modelu Prisma `Device`. Po zmianie schematu należy wykonać:

```powershell
cmd /c npm run prisma:generate
cmd /c npm run prisma:push
```

## 10. Test manualny E2E

1. Uruchom API, frontend i worker oraz podłącz STM32.
2. W AWS IoT MQTT Test Client zasubskrybuj `iot/dev/devices/+/config/#`.
3. W aplikacji otwórz **Konfiguracja**, ustaw np. telemetrię na 15 s i zapisz.
4. Potwierdź publikację `config/desired` z kolejną wersją.
5. W UART oczekuj `MQTT CONFIG: applied version=...`.
6. Potwierdź `config/reported` ze statusem `APPLIED` i równymi wersjami.
7. Sprawdź w UI status `APPLIED` oraz nowy interwał telemetrii.
8. Zrestartuj STM32. W UART oczekuj `CONFIG: loaded version=...`; urządzenie powinno raportować zachowaną konfigurację.
9. Wyślij ręcznie payload z wartością poza zakresem. STM powinien odesłać `REJECTED`, a poprzednia konfiguracja ma pozostać aktywna.
10. W teście odporności przerwij zasilanie podczas zapisu, uruchom ponownie i sprawdź, czy wybrany został poprawny slot bez stanu częściowego.

API oczekuje najwyżej 10 sekund na połączenie MQTT i 10 sekund na brokerowy `PUBACK`.
Wartości można dostroić przez `AWS_IOT_CONNECT_TIMEOUT_MS` i
`AWS_IOT_PUBLISH_TIMEOUT_MS`. Brak potwierdzenia kończy żądanie HTTP statusem `503`,
zamiast pozostawiać interfejs w stanie nieograniczonego oczekiwania.

## 11. Bezpieczeństwo

- Certyfikat API wymaga zarówno `iot:Publish`, jak i `iot:RetainPublish` dla topicu
  `iot/dev/devices/*/config/desired`, ponieważ desired jest publikowany z flagą RETAIN.
- Dostęp do `config/desired` powinien mieć tylko certyfikat API i właściwe urządzenie do subskrypcji.
- Urządzenie publikuje wyłącznie własny `config/reported`.
- Polityki AWS IoT powinny zawężać ARN do środowiska i `deviceId`.
- Certyfikatów, kluczy prywatnych, `.env`, `aws_certs.h` i `aws_iot_config.h` nie wolno commitować.
- Retained message nie może zawierać sekretów; konfiguracja operacyjna nie zawiera poświadczeń ani kluczy.
