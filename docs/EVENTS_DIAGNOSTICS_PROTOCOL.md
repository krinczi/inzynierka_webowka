# Protokół alarmów i diagnostyki STM32H753

Stan: kontrakt wersji 1, zgodny z firmware STM32H753, workerem MQTT i API IoT Manager.

## 1. Przepływ

```text
zdarzenie lokalne -> kolejka RAM STM32 -> MQTT -> AWS IoT Core
AWS IoT Core -> worker -> ingest API -> PostgreSQL -> Socket.IO -> Vue
```

Urządzenie nie publikuje każdego wpisu UART. Do chmury trafiają wyłącznie jawnie
zdefiniowane zdarzenia operacyjne. Zapobiega to ujawnianiu sekretów oraz nadmiernym kosztom.

## 2. Topiki

```text
iot/{env}/devices/{deviceId}/alerts
iot/{env}/devices/{deviceId}/diagnostics
```

## 3. Alarm

```json
{
  "deviceId": "stm32h753zi-dev-01",
  "schemaVersion": 1,
  "eventId": "evt-a1b2c3d4-00000001",
  "severity": "WARNING",
  "code": "ETHERNET_LINK_LOST",
  "message": "Ethernet link was lost",
  "uptimeMs": 125000,
  "configVersion": 2,
  "suppressedCount": 0
}
```

Dozwolone poziomy: `INFO`, `WARNING`, `ALARM`, `CRITICAL`.

`eventId` jest stabilny dla ponowienia tej samej wiadomości. API buduje z niego
deterministyczny identyfikator rekordu, dlatego ponowne dostarczenie nie tworzy duplikatu.

## 4. Log diagnostyczny

```json
{
  "deviceId": "stm32h753zi-dev-01",
  "schemaVersion": 1,
  "logId": "log-a1b2c3d4-00000002",
  "level": "INFO",
  "source": "MQTT",
  "code": "MQTT_CONNECTED",
  "message": "Connection with AWS IoT established",
  "uptimeMs": 130000,
  "configVersion": 2,
  "suppressedCount": 0
}
```

Dozwolone poziomy: `ERROR`, `WARN`, `INFO`, `DEBUG`, `TRACE`.

Firmware publikuje tylko poziomy dozwolone przez bieżące `diagnostics.logLevel`.
`diagnostics.maxMessageBytes` ogranicza wiadomość, a statyczny bufor firmware nakłada
dodatkowy bezpieczny limit 384 bajtów. Znaki sterujące, cudzysłowy i ukośniki są
normalizowane przed utworzeniem JSON.

## 5. Kolejka i throttling

- kolejka ma 8 statycznych elementów i nie korzysta z `malloc`,
- po reconnect wysyłane są najwyżej 2 elementy na przebieg pętli MQTT,
- przy pełnej kolejce `ALARM` i `CRITICAL` wypierają diagnostykę lub mniej ważny alarm,
- powtórzenia tego samego kodu są agregowane w `suppressedCount`,
- cooldown: INFO 60 s, WARNING 30 s, ALARM 10 s, CRITICAL 5 s, diagnostyka 10 s,
- kolejka znajduje się w RAM; restart urządzenia usuwa niewysłane wpisy.

Aktualny lekki klient STM publikuje te wiadomości z QoS 0. Wpis jest zachowywany
w kolejce, jeżeli zapis TLS zwróci błąd. Pełna gwarancja co najmniej jednokrotnego
dostarczenia wymaga w przyszłości QoS 1 i trwałego outboxa.

## 6. Zdarzenia firmware

| Kod                      | Kanał       | Poziom   |
| ------------------------ | ----------- | -------- |
| `ETHERNET_LINK_LOST`     | alerts      | WARNING  |
| `ETHERNET_LINK_RESTORED` | diagnostics | INFO     |
| `TLS_HANDSHAKE_FAILED`   | alerts      | WARNING  |
| `MQTT_CONNECT_FAILED`    | alerts      | WARNING  |
| `MQTT_SESSION_LOST`      | alerts      | WARNING  |
| `MQTT_CONNECTED`         | diagnostics | INFO     |
| `CONFIG_APPLIED`         | diagnostics | INFO     |
| `CONFIG_REJECTED`        | alerts      | WARNING  |
| `FLASH_WRITE_FAILED`     | alerts      | CRITICAL |

## 7. Walidacja po stronie API

API wymaga pełnej koperty wersji 1, sprawdza poziomy, identyfikatory, długości,
liczniki i zgodność `deviceId` z topikiem. Niepoprawny payload otrzymuje HTTP `400`
i nie jest zapisywany. Duplikat prawidłowego `eventId` lub `logId` jest akceptowany,
ale nie tworzy kolejnego rekordu ani zdarzenia realtime.

## 8. Test E2E

1. Zasubskrybuj w AWS IoT Test Client `iot/v1/dev/devices/+/alerts` i
   `iot/v1/dev/devices/+/diagnostics`.
2. Uruchom STM32. Po zestawieniu MQTT oczekuj diagnostyki `MQTT_CONNECTED`.
3. Odłącz Ethernet na kilka sekund i podłącz ponownie.
4. Po reconnect oczekuj `ETHERNET_LINK_LOST`, `ETHERNET_LINK_RESTORED` oraz informacji
   o odzyskaniu sesji.
5. Sprawdź alarm w widoku zdarzeń i wpis w widoku diagnostyki aplikacji.
6. Opublikuj dwukrotnie identyczny payload z tym samym `eventId`; w aplikacji powinien
   pozostać jeden rekord.
7. Ustaw `logLevel=ERROR`; wpisy INFO nie powinny być publikowane.
8. Przywróć `logLevel=INFO` po zakończeniu testu.

## 9. Bezpieczeństwo

- payload nie może zawierać certyfikatów, kluczy, tokenów ani zawartości `.env`,
- kody i źródła są ograniczone do bezpiecznych tokenów,
- wiadomości są ograniczone rozmiarem i normalizowane,
- policy urządzenia powinna pozwalać publikować wyłącznie na jego własne topiki,
- certyfikat workera powinien mieć wyłącznie `Subscribe` i `Receive` dla kanałów ingest.
