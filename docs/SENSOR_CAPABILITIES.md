# Dynamiczne sensory i capabilities

System przyjmuje dowolne metryki numeryczne zarejestrowane przez firmware STM32. Nie ma już zależności backendu i ekranu telemetrii od pięciu zaszytych nazw.

## Przepływ

1. STM32 rejestruje skompilowane sterowniki w slotach `0..31`.
2. Po połączeniu publikuje katalog na `iot/{env}/devices/{deviceId}/capabilities`.
3. Worker przekazuje wiadomość do API.
4. API waliduje rozmiary, ID, sloty, jednostki, magistrale, stany, duplikaty i `registeredMask`.
5. Katalog jest zapisywany w `Device.sensorCapabilities` wraz z `capabilitiesUpdatedAt`.
6. Telemetria schema v2 zawiera `measurements[]`; API sprawdza jej zgodność z katalogiem urządzenia.
7. UI generuje filtry, etykiety i listę konfiguracji z capabilities. Gdy starsze urządzenie nie publikuje katalogu, działa pięcioelementowy fallback.

## Kontrakt capabilities

```json
{
  "deviceId": "stm32h753zi-dev-01",
  "schemaVersion": 1,
  "registryVersion": 1,
  "maxSlots": 32,
  "registeredMask": 35,
  "metrics": [
    {
      "slot": 5,
      "id": "pressure",
      "label": "Pressure",
      "unit": "hPa",
      "driver": "bmp280",
      "bus": "I2C",
      "state": "AVAILABLE",
      "minimumMilli": 300000,
      "maximumMilli": 1100000
    }
  ],
  "unsupportedDevices": []
}
```

Dozwolone magistrale: `INTERNAL`, `ADC`, `I2C`, `SPI`, `UART`, `CAN`, `ONEWIRE`, `DIGITAL`, `VIRTUAL`.

## Kontrakt telemetrii v2

```json
{
  "deviceId": "stm32h753zi-dev-01",
  "schemaVersion": 2,
  "configVersion": 8,
  "uptimeMs": 120000,
  "measurements": [
    {
      "slot": 5,
      "metric": "pressure",
      "value": 1007.25,
      "unit": "hPa",
      "quality": "GOOD"
    }
  ],
  "unavailableMetrics": [],
  "interactionMode": false
}
```

API zapisuje próbki `GOOD` i `STALE`. Odczyty `ERROR` i `UNAVAILABLE` nie są zapisywane jako liczby. Maksymalna liczba pomiarów w jednej wiadomości wynosi 32.

## Device Shadow v3

`configuration.telemetry.enabledMetrics` może zawierać do 32 poprawnych ID. Jeśli urządzenie opublikowało capabilities, API nie pozwoli włączyć metryki spoza jego rejestru. Firmware również odrzuci nazwę, której nie potrafi zmapować na slot.

Po zmianie schematu Prisma należy jednorazowo wykonać w środowisku deweloperskim:

```powershell
npm run prisma:push
npm run prisma:generate
```

W środowisku produkcyjnym zmianę pól `sensorCapabilities` i `capabilitiesUpdatedAt` należy wdrożyć kontrolowaną migracją bazy zamiast `db push`.
