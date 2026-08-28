<template>
  <section class="configuration-page" :class="{ 'is-loading': isLoading }">
    <header class="configuration-overview">
      <div class="configuration-overview-copy">
        <div class="configuration-overview-meta">
          <span class="configuration-shadow-chip">
            <span />
            {{ configuration?.shadowSync ? 'AWS Device Shadow' : 'Magazyn lokalny' }}
          </span>
          <span>{{ lastReportLabel }}</span>
        </div>
        <p class="eyebrow">Zarządzanie stanem</p>
        <h2>Konfiguracja urządzeń</h2>
        <p>
          Definiuj parametry pracy, śledź synchronizację z chmurą i upewnij się, że urządzenie
          zastosowało właściwą wersję ustawień.
        </p>
        <div class="toolbar">
          <button
            class="primary-button"
            type="button"
            :disabled="isLoading || refreshing || !selectedDeviceId"
            @click="refreshConfiguration"
          >
            <i :class="isLoading || refreshing ? 'pi pi-spin pi-spinner' : 'pi pi-download'" />
            {{ isLoading || refreshing ? 'Pobieranie…' : 'Pobierz konfigurację' }}
          </button>
          <button
            class="secondary-button"
            type="button"
            :disabled="!selectedDeviceId"
            @click="exportHistory"
          >
            <i class="pi pi-file-export" /> Eksport historii
          </button>
        </div>
      </div>

      <div class="configuration-overview-stats" aria-label="Podsumowanie konfiguracji">
        <div>
          <span>Wersja żądana</span>
          <strong>v{{ configuration?.sync.requestVersion ?? '—' }}</strong>
          <small>stan z aplikacji</small>
        </div>
        <div>
          <span>Wersja raportowana</span>
          <strong>v{{ configuration?.sync.reportedVersion ?? '—' }}</strong>
          <small>potwierdzona przez STM32</small>
        </div>
        <div>
          <span>Synchronizacja</span>
          <strong class="configuration-state-stat">{{ syncInfo.label }}</strong>
          <small>{{ selectedDeviceName }}</small>
        </div>
        <div>
          <span>Historia</span>
          <strong>{{ history.length }}</strong>
          <small>zapisanych wersji</small>
        </div>
      </div>
    </header>

    <div v-if="pageError" class="configuration-alert" role="alert">
      <div>
        <i class="pi pi-exclamation-triangle" />
        <span>{{ pageError }}</span>
      </div>
      <button class="secondary-button compact-button" type="button" @click="loadData()">
        Spróbuj ponownie
      </button>
    </div>

    <section class="panel configuration-sync-panel" aria-labelledby="configuration-sync-title">
      <div class="configuration-sync-heading">
        <div>
          <p class="panel-kicker">Przepływ stanu</p>
          <h2 id="configuration-sync-title">Synchronizacja konfiguracji</h2>
        </div>
        <span class="configuration-sync-badge" :class="syncInfo.tone">
          <span />
          {{ syncInfo.label }}
        </span>
      </div>

      <div class="configuration-sync-flow" :class="syncInfo.tone">
        <article>
          <span class="configuration-sync-icon"><i class="pi pi-desktop" /></span>
          <div>
            <small>Aplikacja</small>
            <strong>Desired v{{ configuration?.sync.requestVersion ?? '—' }}</strong>
            <span>Stan zapisany przez operatora</span>
          </div>
        </article>

        <div class="configuration-sync-arrow" aria-hidden="true">
          <span />
          <i class="pi pi-angle-right" />
        </div>

        <article>
          <span class="configuration-sync-icon"><i class="pi pi-cloud" /></span>
          <div>
            <small>Transport</small>
            <strong>{{ configuration?.shadowSync ? 'Device Shadow' : 'Tryb lokalny' }}</strong>
            <span>{{
              configuration?.shadowSync ? 'Stan trwały w AWS IoT' : 'Bez aktywnego transportu'
            }}</span>
          </div>
        </article>

        <div class="configuration-sync-arrow" aria-hidden="true">
          <span />
          <i class="pi pi-angle-right" />
        </div>

        <article>
          <span class="configuration-sync-icon"><i class="pi pi-microchip" /></span>
          <div>
            <small>Urządzenie</small>
            <strong>Reported v{{ configuration?.sync.reportedVersion ?? '—' }}</strong>
            <span>{{ selectedDeviceName }}</span>
          </div>
        </article>
      </div>

      <p v-if="configuration?.sync.message" class="configuration-sync-message">
        <i :class="syncInfo.icon" />
        {{ configuration.sync.message }}
      </p>
    </section>

    <section class="panel configuration-editor-panel" aria-labelledby="configuration-editor-title">
      <div class="configuration-editor-heading">
        <div class="configuration-editor-copy">
          <span><i class="pi pi-sliders-h" /></span>
          <div>
            <p class="panel-kicker">Stan żądany</p>
            <h2 id="configuration-editor-title">Konfiguracja urządzenia</h2>
          </div>
        </div>

        <div class="configuration-editor-toolbar">
          <label class="configuration-device-select">
            <span class="sr-only">Urządzenie</span>
            <i class="pi pi-microchip" />
            <AppSelect
              v-model="selectedDeviceId"
              menu-label="Urządzenia"
              @change="handleDeviceChange"
            >
              <option v-for="device in devices" :key="device.id" :value="device.id">
                {{ device.name }}
              </option>
            </AppSelect>
          </label>
          <span class="configuration-dirty-chip" :class="{ 'is-dirty': isDirty }">
            <span />
            {{ isDirty ? 'Niezapisane zmiany' : 'Brak lokalnych zmian' }}
          </span>
        </div>
      </div>

      <div class="configuration-form-grid">
        <article class="configuration-form-card config-telemetry-card">
          <header>
            <span><i class="pi pi-chart-line" /></span>
            <div>
              <h3>Telemetria</h3>
              <p>Częstotliwość i zakres wysyłanych pomiarów.</p>
            </div>
          </header>

          <label class="field">
            <span>Częstotliwość raportowania</span>
            <span class="configuration-input-wrap">
              <i class="pi pi-clock" />
              <input
                v-model.number="form.telemetry.frequencySeconds"
                type="number"
                min="5"
                max="3600"
              />
              <small>s</small>
            </span>
            <small>Dozwolony zakres: 5–3600 sekund.</small>
          </label>

          <fieldset class="configuration-metrics-fieldset">
            <legend>Aktywne parametry</legend>
            <div class="configuration-metric-options">
              <label v-for="metric in telemetryMetrics" :key="metric.value">
                <input
                  v-model="form.telemetry.enabledMetrics"
                  type="checkbox"
                  :value="metric.value"
                />
                <span><i :class="metric.icon" /> {{ metric.label }}</span>
              </label>
            </div>
          </fieldset>
        </article>

        <article class="configuration-form-card config-diagnostics-card">
          <header>
            <span><i class="pi pi-list-check" /></span>
            <div>
              <h3>Diagnostyka</h3>
              <p>Szczegółowość i maksymalny rozmiar komunikatu.</p>
            </div>
          </header>

          <label class="field">
            <span>Poziom logowania</span>
            <span class="configuration-input-wrap">
              <i class="pi pi-align-left" />
              <AppSelect v-model="form.diagnostics.logLevel" menu-label="Poziomy logowania">
                <option v-for="level in logLevels" :key="level" :value="level">
                  {{ level }}
                </option>
              </AppSelect>
            </span>
          </label>

          <label class="field">
            <span>Maksymalny rozmiar logu</span>
            <span class="configuration-input-wrap">
              <i class="pi pi-file" />
              <input
                v-model.number="form.diagnostics.maxMessageBytes"
                type="number"
                min="64"
                max="4096"
              />
              <small>B</small>
            </span>
            <small>Dozwolony zakres: 64–4096 bajtów.</small>
          </label>
        </article>

        <article class="configuration-form-card config-network-card">
          <header>
            <span><i class="pi pi-wifi" /></span>
            <div>
              <h3>Sieć MQTT</h3>
              <p>Parametry utrzymania aktywnej sesji z brokerem.</p>
            </div>
          </header>

          <label class="field">
            <span>Tryb adresacji</span>
            <AppSelect v-model="form.network.addressingMode" menu-label="Tryb adresacji sieci">
              <option value="DHCP">DHCP — automatyczny</option>
              <option value="STATIC">Statyczny IPv4</option>
            </AppSelect>
            <small>Zmiana jest zapisywana w Flash i powoduje kontrolowany reconnect.</small>
          </label>

          <label class="field">
            <span>Interwał keep alive</span>
            <span class="configuration-input-wrap">
              <i class="pi pi-clock" />
              <input
                v-model.number="form.network.mqttKeepAliveSeconds"
                type="number"
                min="15"
                max="900"
              />
              <small>s</small>
            </span>
            <small>Dozwolony zakres: 15–900 sekund.</small>
          </label>

          <label class="configuration-switch-row">
            <span>
              <strong>Awaryjny powrót do DHCP</strong>
              <small>
                Po trzech nieudanych połączeniach z AWS urządzenie odzyska łączność przez DHCP.
              </small>
            </span>
            <input v-model="form.network.dhcpFallbackEnabled" type="checkbox" />
            <span class="configuration-switch" aria-hidden="true"><span /></span>
          </label>

          <div v-if="form.network.addressingMode === 'STATIC'" class="form-grid">
            <label class="field">
              <span>Adres IPv4</span>
              <input v-model.trim="form.network.ipv4Address" inputmode="decimal" />
            </label>
            <label class="field">
              <span>Maska podsieci</span>
              <input v-model.trim="form.network.subnetMask" inputmode="decimal" />
            </label>
            <label class="field">
              <span>Brama domyślna</span>
              <input v-model.trim="form.network.gateway" inputmode="decimal" />
            </label>
            <label class="field">
              <span>DNS podstawowy</span>
              <input v-model.trim="form.network.dnsPrimary" inputmode="decimal" />
            </label>
            <label class="field">
              <span>DNS zapasowy</span>
              <input v-model.trim="form.network.dnsSecondary" inputmode="decimal" />
            </label>
          </div>
        </article>

        <article class="configuration-form-card config-firmware-card">
          <header>
            <span><i class="pi pi-history" /></span>
            <div>
              <h3>Firmware</h3>
              <p>Polityka bezpiecznego powrotu do poprzedniego obrazu.</p>
            </div>
          </header>

          <label class="configuration-switch-row">
            <span>
              <strong>Zezwalaj na rollback</strong>
              <small>Powrót do poprzedniej wersji po nieudanym starcie.</small>
            </span>
            <input v-model="form.firmware.allowRollback" type="checkbox" />
            <span class="configuration-switch" aria-hidden="true"><span /></span>
          </label>
        </article>
      </div>

      <div v-if="validationErrors.length" class="configuration-validation" role="alert">
        <i class="pi pi-exclamation-circle" />
        <div>
          <strong>Sprawdź konfigurację</strong>
          <ul>
            <li v-for="validationError in validationErrors" :key="validationError">
              {{ validationError }}
            </li>
          </ul>
        </div>
      </div>

      <p v-if="saveMessage" class="configuration-feedback is-success">
        <i class="pi pi-check-circle" />
        {{ saveMessage }}
      </p>
      <p v-if="saveError" class="configuration-feedback is-error">
        <i class="pi pi-exclamation-circle" />
        {{ saveError }}
      </p>

      <label class="field configuration-change-reason">
        <span>Opis zmiany (opcjonalny)</span>
        <input
          v-model.trim="changeReason"
          maxlength="240"
          placeholder="Np. ograniczenie częstotliwości telemetrii na potrzeby testu"
        />
        <small v-if="restoredFromVersion">
          Przywracasz snapshot v{{ restoredFromVersion }} jako nową wersję konfiguracji.
        </small>
      </label>

      <footer class="configuration-editor-footer">
        <p>
          <i class="pi pi-info-circle" />
          Wysłanie tworzy nową wersję desired; zgodność potwierdzi dopiero stan reported urządzenia.
        </p>
        <div>
          <button
            class="secondary-button"
            type="button"
            :disabled="refreshing || saving || !configuration"
            @click="loadReportedIntoForm"
          >
            <i class="pi pi-download" />
            Wczytaj reported
          </button>
          <button
            class="secondary-button"
            type="button"
            :disabled="!isDirty || saving"
            @click="resetForm"
          >
            <i class="pi pi-undo" />
            Cofnij zmiany
          </button>
          <button
            class="primary-button"
            type="button"
            :disabled="saving || !isDirty || !formIsValid || !selectedDeviceId"
            @click="save"
          >
            <i :class="saving ? 'pi pi-spin pi-spinner' : 'pi pi-send'" />
            {{ saving ? 'Wysyłanie…' : 'Wyślij konfigurację' }}
          </button>
        </div>
      </footer>
    </section>

    <section
      class="panel configuration-comparison-panel"
      aria-labelledby="configuration-comparison-title"
    >
      <div class="configuration-comparison-heading">
        <div>
          <p class="panel-kicker">Weryfikacja urządzenia</p>
          <h2 id="configuration-comparison-title">Desired a reported</h2>
          <p>Porównanie konfiguracji zapisanej w chmurze ze stanem raportowanym przez STM32.</p>
        </div>
        <span class="configuration-match-chip" :class="{ 'is-matched': allValuesMatch }">
          <i :class="allValuesMatch ? 'pi pi-check-circle' : 'pi pi-clock'" />
          {{ allValuesMatch ? 'Wartości zgodne' : 'Oczekiwanie na zgodność' }}
        </span>
      </div>

      <div class="configuration-comparison-table" role="table">
        <div class="configuration-comparison-row is-header" role="row">
          <span role="columnheader">Parametr</span>
          <span role="columnheader">Desired</span>
          <span role="columnheader">Reported</span>
          <span role="columnheader">Zgodność</span>
        </div>
        <div
          v-for="row in comparisonRows"
          :key="row.label"
          class="configuration-comparison-row"
          role="row"
        >
          <strong role="cell">{{ row.label }}</strong>
          <span role="cell">{{ row.desired }}</span>
          <span role="cell">{{ row.reported }}</span>
          <span role="cell" class="configuration-row-status" :class="{ 'is-matched': row.matched }">
            <i :class="row.matched ? 'pi pi-check' : 'pi pi-minus'" />
            {{ row.matched ? 'Zgodne' : 'Różne' }}
          </span>
        </div>
      </div>

      <details class="configuration-json-details">
        <summary><i class="pi pi-code" /> Pokaż surowy stan reported</summary>
        <pre>{{ reportedJson }}</pre>
      </details>
    </section>

    <section
      class="panel configuration-history-panel"
      aria-labelledby="configuration-history-title"
    >
      <div class="configuration-history-heading">
        <div>
          <p class="panel-kicker">Ślad audytowy</p>
          <h2 id="configuration-history-title">Historia zmian</h2>
          <p>Każdy zapis tworzy niezmienny rekord nowej wersji konfiguracji.</p>
        </div>
        <span>{{ history.length }} wersji</span>
      </div>

      <div v-if="history.length" class="configuration-history-list">
        <article v-for="entry in history" :key="entry.id">
          <span class="configuration-history-version">v{{ entry.version }}</span>
          <div>
            <strong>{{ entry.changeReason || 'Zmiana konfiguracji' }}</strong>
            <span title="Identyfikator użytkownika">
              Operator {{ shortUserId(entry.changedByUserId) }}
              <template v-if="entry.restoredFromVersion">
                · przywrócono z v{{ entry.restoredFromVersion }}
              </template>
            </span>
          </div>
          <time :datetime="entry.createdAt">
            <strong>{{ formatTime(entry.createdAt) }}</strong>
            <span>{{ formatDate(entry.createdAt) }}</span>
          </time>
          <button
            class="secondary-button configuration-history-restore"
            type="button"
            :disabled="saving || configurationMatches(entry.desired, configuration?.desired)"
            @click="prepareConfigurationRestore(entry)"
          >
            <i
              :class="
                configurationMatches(entry.desired, configuration?.desired)
                  ? 'pi pi-check'
                  : 'pi pi-history'
              "
            />
            {{
              configurationMatches(entry.desired, configuration?.desired) ? 'Aktualna' : 'Przywróć'
            }}
          </button>
        </article>
      </div>

      <div v-else-if="!isLoading" class="configuration-empty-state">
        <span><i class="pi pi-history" /></span>
        <h3>Brak zapisanych zmian</h3>
        <p>Pierwsza wersja pojawi się tutaj po zapisaniu konfiguracji.</p>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import AppSelect from '../components/AppSelect.vue';
import { api, downloadApi } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';

type LogLevel = 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'TRACE';
type SyncStatus = 'PENDING' | 'APPLIED' | 'REJECTED';

interface Device {
  id: string;
  name: string;
  capabilities?: {
    metrics: Array<{
      id: string;
      label: string;
      unit: string;
      bus: string;
      state: string;
    }>;
  } | null;
}

interface DeviceConfiguration {
  telemetry: {
    frequencySeconds: number;
    enabledMetrics: string[];
  };
  diagnostics: {
    logLevel: LogLevel;
    maxMessageBytes: number;
  };
  network: {
    mqttKeepAliveSeconds: number;
    addressingMode: 'DHCP' | 'STATIC';
    dhcpFallbackEnabled: boolean;
    ipv4Address: string;
    subnetMask: string;
    gateway: string;
    dnsPrimary: string;
    dnsSecondary: string;
  };
  firmware: {
    allowRollback: boolean;
  };
}

interface ConfigurationSync {
  status: SyncStatus;
  requestVersion: number;
  reportedVersion: number;
  message: string | null;
  reportedAt: string | null;
}

interface ConfigurationResponse {
  version: number;
  desired: DeviceConfiguration;
  reported: DeviceConfiguration;
  sync: ConfigurationSync;
  shadowSync?: boolean;
  delivery?: {
    sentToAws: boolean;
    unchanged?: boolean;
  };
}

interface ConfigurationHistoryEntry {
  id: string;
  deviceId: string;
  version: number;
  desired: DeviceConfiguration;
  changedByUserId: string;
  changeReason: string | null;
  restoredFromVersion: number | null;
  createdAt: string;
}

interface ComparisonRow {
  label: string;
  desired: string;
  reported: string;
  matched: boolean;
}

const baseTelemetryMetrics = [
  { value: 'temperature', label: 'Temperatura', icon: 'pi pi-sun' },
  { value: 'humidity', label: 'Wilgotność', icon: 'pi pi-cloud' },
  { value: 'voltage', label: 'Napięcie', icon: 'pi pi-bolt' },
  { value: 'current', label: 'Prąd', icon: 'pi pi-wave-pulse' },
  { value: 'signal', label: 'Sygnał', icon: 'pi pi-wifi' }
];
const logLevels: LogLevel[] = ['ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE'];

const devices = ref<Device[]>([]);
const selectedDeviceId = ref('');
const configuration = ref<ConfigurationResponse | null>(null);
const history = ref<ConfigurationHistoryEntry[]>([]);
const isLoading = ref(false);
const refreshing = ref(false);
const saving = ref(false);
const saveMessage = ref('');
const saveError = ref('');
const pageError = ref('');
const changeReason = ref('');
const restoredFromVersion = ref<number | null>(null);
const form = reactive<DeviceConfiguration>({
  telemetry: { frequencySeconds: 30, enabledMetrics: ['temperature', 'voltage'] },
  diagnostics: { logLevel: 'INFO', maxMessageBytes: 512 },
  network: {
    mqttKeepAliveSeconds: 60,
    addressingMode: 'DHCP',
    dhcpFallbackEnabled: true,
    ipv4Address: '0.0.0.0',
    subnetMask: '0.0.0.0',
    gateway: '0.0.0.0',
    dnsPrimary: '0.0.0.0',
    dnsSecondary: '0.0.0.0'
  },
  firmware: { allowRollback: false }
});

const selectedDeviceName = computed(
  () =>
    devices.value.find((device) => device.id === selectedDeviceId.value)?.name ?? 'Brak urządzenia'
);

const telemetryMetrics = computed(() => {
  const selected = devices.value.find((device) => device.id === selectedDeviceId.value);
  const capabilities = selected?.capabilities?.metrics;
  if (!capabilities?.length) return baseTelemetryMetrics;

  const baseById = new Map(baseTelemetryMetrics.map((metric) => [metric.value, metric]));
  return capabilities.map((capability) => {
    const base = baseById.get(capability.id);
    return {
      value: capability.id,
      label: capability.label || base?.label || capability.id,
      icon:
        base?.icon ??
        (capability.bus === 'I2C' || capability.bus === 'SPI' ? 'pi pi-box' : 'pi pi-gauge')
    };
  });
});

const syncInfo = computed(() => {
  switch (configuration.value?.sync.status) {
    case 'APPLIED':
      return { label: 'Zsynchronizowana', tone: 'sync-applied', icon: 'pi pi-check-circle' };
    case 'REJECTED':
      return { label: 'Odrzucona', tone: 'sync-rejected', icon: 'pi pi-times-circle' };
    default:
      return { label: 'Oczekująca', tone: 'sync-pending', icon: 'pi pi-clock' };
  }
});

const lastReportLabel = computed(() => {
  const reportedAt = configuration.value?.sync.reportedAt;
  return reportedAt ? `Raport ${formatDateTime(reportedAt)}` : 'Brak czasu ostatniego raportu';
});

function ipv4Octets(value: string) {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^(0|[1-9]\d{0,2})$/.test(part) ? Number(part) : -1));
  return octets.every((octet) => octet >= 0 && octet <= 255) ? octets : null;
}

function ipv4Number(value: string) {
  const octets = ipv4Octets(value);
  if (!octets) return null;
  return (((octets[0] << 24) >>> 0) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
}

function isIpv4(value: string) {
  return ipv4Octets(value) !== null;
}

function isContiguousNetmask(value: string) {
  const mask = ipv4Number(value);
  if (mask === null || mask === 0 || mask === 0xffffffff) return false;
  const inverted = ~mask >>> 0;
  return (inverted & ((inverted + 1) >>> 0)) === 0;
}

function staticAddressAndGatewayMatch(network: DeviceConfiguration['network']) {
  const address = ipv4Number(network.ipv4Address);
  const mask = ipv4Number(network.subnetMask);
  const gateway = ipv4Number(network.gateway);
  if (address === null || mask === null || gateway === null) return false;
  return (address & mask) >>> 0 === (gateway & mask) >>> 0;
}

const validationErrors = computed(() => {
  const errors: string[] = [];
  if (
    !Number.isInteger(form.telemetry.frequencySeconds) ||
    form.telemetry.frequencySeconds < 5 ||
    form.telemetry.frequencySeconds > 3600
  ) {
    errors.push('Częstotliwość telemetrii musi być liczbą całkowitą od 5 do 3600 sekund.');
  }
  if (form.telemetry.enabledMetrics.length === 0) {
    errors.push('Wybierz co najmniej jeden parametr telemetryczny.');
  }
  if (
    !Number.isInteger(form.diagnostics.maxMessageBytes) ||
    form.diagnostics.maxMessageBytes < 64 ||
    form.diagnostics.maxMessageBytes > 4096
  ) {
    errors.push('Maksymalny rozmiar logu musi wynosić od 64 do 4096 bajtów.');
  }
  if (
    !Number.isInteger(form.network.mqttKeepAliveSeconds) ||
    form.network.mqttKeepAliveSeconds < 15 ||
    form.network.mqttKeepAliveSeconds > 900
  ) {
    errors.push('MQTT keep alive musi być liczbą całkowitą od 15 do 900 sekund.');
  }
  if (form.network.addressingMode === 'STATIC') {
    const addresses = [
      form.network.ipv4Address,
      form.network.subnetMask,
      form.network.gateway,
      form.network.dnsPrimary,
      form.network.dnsSecondary
    ];
    if (addresses.some((value) => !isIpv4(value))) {
      errors.push('Wszystkie pola sieci statycznej muszą zawierać poprawne adresy IPv4.');
    }
    if (!isContiguousNetmask(form.network.subnetMask)) {
      errors.push('Maska podsieci musi być ciągła, np. 255.255.255.0.');
    }
    if (!staticAddressAndGatewayMatch(form.network)) {
      errors.push('Adres IPv4 i brama muszą należeć do tej samej podsieci.');
    }
  }
  return errors;
});

const formIsValid = computed(() => validationErrors.value.length === 0);
const isDirty = computed(() => {
  if (!configuration.value) return false;
  return !configurationMatches(formSnapshot(), configuration.value.desired);
});

const comparisonRows = computed<ComparisonRow[]>(() => {
  const desired = configuration.value?.desired;
  const reported = configuration.value?.reported;
  if (!desired || !reported) return [];

  const values = [
    {
      label: 'Częstotliwość telemetrii',
      desired: `${desired.telemetry.frequencySeconds} s`,
      reported: `${reported.telemetry.frequencySeconds} s`
    },
    {
      label: 'Parametry telemetryczne',
      desired: metricList(desired.telemetry.enabledMetrics),
      reported: metricList(reported.telemetry.enabledMetrics)
    },
    {
      label: 'Poziom logowania',
      desired: desired.diagnostics.logLevel,
      reported: reported.diagnostics.logLevel
    },
    {
      label: 'Maksymalny rozmiar logu',
      desired: `${desired.diagnostics.maxMessageBytes} B`,
      reported: `${reported.diagnostics.maxMessageBytes} B`
    },
    {
      label: 'MQTT keep alive',
      desired: `${desired.network.mqttKeepAliveSeconds} s`,
      reported: `${reported.network.mqttKeepAliveSeconds} s`
    },
    {
      label: 'Adresacja sieci',
      desired: desired.network.addressingMode,
      reported: reported.network.addressingMode
    },
    {
      label: 'Rollback firmware',
      desired: desired.firmware.allowRollback ? 'Dozwolony' : 'Wyłączony',
      reported: reported.firmware.allowRollback ? 'Dozwolony' : 'Wyłączony'
    }
  ];

  return values.map((row) => ({ ...row, matched: row.desired === row.reported }));
});

const allValuesMatch = computed(
  () => comparisonRows.value.length > 0 && comparisonRows.value.every((row) => row.matched)
);
const reportedJson = computed(() => JSON.stringify(configuration.value?.reported ?? {}, null, 2));

function formSnapshot(): DeviceConfiguration {
  return {
    telemetry: {
      frequencySeconds: form.telemetry.frequencySeconds,
      enabledMetrics: [...form.telemetry.enabledMetrics]
    },
    diagnostics: { ...form.diagnostics },
    network: { ...form.network },
    firmware: { ...form.firmware }
  };
}

function applyConfiguration(source: DeviceConfiguration) {
  form.telemetry.frequencySeconds = source.telemetry.frequencySeconds;
  form.telemetry.enabledMetrics = [...source.telemetry.enabledMetrics];
  form.diagnostics.logLevel = source.diagnostics.logLevel;
  form.diagnostics.maxMessageBytes = source.diagnostics.maxMessageBytes;
  form.network.mqttKeepAliveSeconds = source.network.mqttKeepAliveSeconds;
  form.network.addressingMode = source.network.addressingMode;
  form.network.dhcpFallbackEnabled = source.network.dhcpFallbackEnabled;
  form.network.ipv4Address = source.network.ipv4Address;
  form.network.subnetMask = source.network.subnetMask;
  form.network.gateway = source.network.gateway;
  form.network.dnsPrimary = source.network.dnsPrimary;
  form.network.dnsSecondary = source.network.dnsSecondary;
  form.firmware.allowRollback = source.firmware.allowRollback;
}

function configurationMatches(
  left: DeviceConfiguration | undefined,
  right: DeviceConfiguration | undefined
) {
  return Boolean(left && right && JSON.stringify(left) === JSON.stringify(right));
}

function prepareConfigurationRestore(entry: ConfigurationHistoryEntry) {
  applyConfiguration(entry.desired);
  restoredFromVersion.value = entry.version;
  changeReason.value = `Przywrócenie ustawień z wersji v${entry.version}`;
  saveError.value = '';
  saveMessage.value = `Wczytano wersję v${entry.version}. Sprawdź wartości i wybierz „Wyślij konfigurację”, aby przywrócić ją jako nową wersję.`;
  requestAnimationFrame(() => {
    document.getElementById('configuration-editor-title')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start'
    });
  });
}

async function loadData(showLoading = true, overwriteForm = true) {
  if (!selectedDeviceId.value) return false;
  const preserveLocalEdits = !overwriteForm && isDirty.value;
  if (showLoading) isLoading.value = true;
  pageError.value = '';
  try {
    const [configurationResult, historyResult] = await Promise.all([
      api<ConfigurationResponse>(`/configuration/devices/${selectedDeviceId.value}`),
      api<ConfigurationHistoryEntry[]>(`/configuration/devices/${selectedDeviceId.value}/history`)
    ]);
    configuration.value = configurationResult;
    history.value = historyResult;
    if (!preserveLocalEdits) applyConfiguration(configurationResult.desired);
    return true;
  } catch (loadError) {
    pageError.value =
      loadError instanceof Error ? loadError.message : 'Nie udało się pobrać konfiguracji.';
    return false;
  } finally {
    if (showLoading) isLoading.value = false;
  }
}

async function refreshConfiguration() {
  refreshing.value = true;
  saveMessage.value = '';
  saveError.value = '';
  try {
    await loadData(false, true);
    clearChangeMetadata();
  } finally {
    refreshing.value = false;
  }
}

async function loadReportedIntoForm() {
  refreshing.value = true;
  saveMessage.value = '';
  saveError.value = '';
  try {
    const loaded = await loadData(false, false);
    if (!loaded || !configuration.value) return;
    applyConfiguration(configuration.value.reported);
    clearChangeMetadata();
    saveMessage.value = 'Wczytano stan reported do formularza. Zmiany nie zostały jeszcze wysłane.';
  } finally {
    refreshing.value = false;
  }
}

async function handleDeviceChange() {
  saveMessage.value = '';
  saveError.value = '';
  clearChangeMetadata();
  await loadData(true, true);
}

async function save() {
  if (!selectedDeviceId.value || !formIsValid.value || !isDirty.value) return;
  saving.value = true;
  saveMessage.value = '';
  saveError.value = '';
  try {
    const result = await api<ConfigurationResponse>(
      `/configuration/devices/${selectedDeviceId.value}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          ...formSnapshot(),
          baseVersion: configuration.value?.version,
          changeReason: changeReason.value || undefined,
          restoredFromVersion: restoredFromVersion.value ?? undefined
        })
      }
    );
    saveMessage.value = result.delivery?.unchanged
      ? 'Konfiguracja jest już aktualna — nie utworzono nowej wersji.'
      : result.delivery?.sentToAws
        ? 'Konfiguracja wysłana. Oczekiwanie na potwierdzenie STM32.'
        : 'Konfiguracja zapisana lokalnie. AWS IoT nie jest skonfigurowany.';
    await loadData(false, true);
    clearChangeMetadata();
  } catch (error) {
    saveError.value =
      error instanceof Error ? error.message : 'Nie udało się zapisać konfiguracji.';
  } finally {
    saving.value = false;
  }
}

function resetForm() {
  if (configuration.value) applyConfiguration(configuration.value.desired);
  saveError.value = '';
  clearChangeMetadata();
}

function clearChangeMetadata() {
  changeReason.value = '';
  restoredFromVersion.value = null;
}

async function exportHistory() {
  if (!selectedDeviceId.value) return;
  try {
    await downloadApi(
      `/exports?resource=configuration&format=csv&deviceId=${encodeURIComponent(selectedDeviceId.value)}`
    );
  } catch (error) {
    pageError.value =
      error instanceof Error ? error.message : 'Nie udało się wyeksportować historii konfiguracji.';
  }
}

async function loadInitialData() {
  isLoading.value = true;
  pageError.value = '';
  try {
    devices.value = await api<Device[]>('/devices');
    selectedDeviceId.value = devices.value[0]?.id ?? '';
    await loadData(false, true);
  } catch (loadError) {
    pageError.value =
      loadError instanceof Error ? loadError.message : 'Nie udało się uruchomić konfiguracji.';
  } finally {
    isLoading.value = false;
  }
}

function metricList(metrics: string[]) {
  return metrics
    .map((metric) => telemetryMetrics.value.find((item) => item.value === metric)?.label ?? metric)
    .join(', ');
}

function shortUserId(id: string) {
  return id.length > 10 ? `${id.slice(0, 8)}…` : id;
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat('pl-PL', {
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value));
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('pl-PL', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  }).format(new Date(value));
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('pl-PL', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value));
}

onMounted(loadInitialData);
useRealtimeRefresh(['iot.config.reported', 'iot.status'], async () => {
  await loadData(false, false);
});
useRealtimeRefresh(['iot.capabilities'], async () => {
  devices.value = await api<Device[]>('/devices');
  await loadData(false, false);
});
</script>

<style src="../configuration.css"></style>
