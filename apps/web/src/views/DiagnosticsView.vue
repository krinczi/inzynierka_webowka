<template>
  <section class="diagnostics-page" :class="{ 'is-loading': isLoading }">
    <header class="diagnostics-overview">
      <div class="diagnostics-overview-copy">
        <div class="diagnostics-overview-meta">
          <span class="diagnostics-monitor-chip">
            <span />
            Kanał diagnostyczny
          </span>
          <span>{{ latestLogLabel }}</span>
        </div>
        <p class="eyebrow">Centrum serwisowe</p>
        <h2>Diagnostyka urządzeń</h2>
        <p>
          Analizuj logi urządzenia, wychwytuj anomalie i uruchamiaj czasową sesję serwisową bez
          utraty kontroli nad systemem.
        </p>
        <div class="toolbar">
          <button
            class="primary-button"
            type="button"
            :disabled="isLoading || !selectedDeviceId"
            @click="refreshSelectedDevice()"
          >
            <i :class="isLoading ? 'pi pi-spin pi-spinner' : 'pi pi-refresh'" />
            {{ isLoading ? 'Pobieranie…' : 'Odśwież diagnostykę' }}
          </button>
          <button
            class="secondary-button"
            type="button"
            :disabled="!selectedDeviceId"
            @click="exportDiagnostics"
          >
            <i class="pi pi-download" /> Eksport CSV
          </button>
        </div>
      </div>

      <div class="diagnostics-overview-stats" aria-label="Podsumowanie diagnostyki">
        <div>
          <span>Wpisy</span>
          <strong>{{ logs.length }}</strong>
          <small>w bieżącym widoku</small>
        </div>
        <div>
          <span>Błędy</span>
          <strong>{{ errorCount }}</strong>
          <small>poziom ERROR</small>
        </div>
        <div>
          <span>Ostrzeżenia</span>
          <strong>{{ warningCount }}</strong>
          <small>poziom WARN</small>
        </div>
        <div>
          <span>Tryb interakcji</span>
          <strong class="diagnostics-state-stat">
            {{ debugStatus?.enabled ? 'Aktywny' : 'Wyłączony' }}
          </strong>
          <small>{{ selectedDeviceName }}</small>
        </div>
      </div>
    </header>

    <div v-if="pageError" class="diagnostics-alert" role="alert">
      <div>
        <i class="pi pi-exclamation-triangle" />
        <span>{{ pageError }}</span>
      </div>
      <button
        class="secondary-button compact-button"
        type="button"
        @click="refreshSelectedDevice()"
      >
        Spróbuj ponownie
      </button>
    </div>

    <section class="diagnostics-level-section" aria-labelledby="diagnostics-level-title">
      <div class="diagnostics-section-heading">
        <div>
          <p class="panel-kicker">Poziomy logowania</p>
          <h2 id="diagnostics-level-title">Struktura bieżących wpisów</h2>
        </div>
        <span>Dane dla urządzenia {{ selectedDeviceName }}</span>
      </div>

      <div class="diagnostics-level-grid">
        <article
          v-for="level in levelCards"
          :key="level.value"
          class="diagnostics-level-card"
          :class="level.tone"
        >
          <span class="diagnostics-level-icon"><i :class="level.icon" /></span>
          <div>
            <span>{{ level.label }}</span>
            <strong>{{ levelCount(level.levels) }}</strong>
          </div>
          <small>{{ level.description }}</small>
        </article>
      </div>
    </section>

    <div class="diagnostics-control-grid">
      <section class="panel interaction-panel" aria-labelledby="interaction-panel-title">
        <div class="diagnostics-panel-heading">
          <div class="diagnostics-panel-copy">
            <span><i class="pi pi-bolt" /></span>
            <div>
              <p class="panel-kicker">Serwis zdalny</p>
              <h2 id="interaction-panel-title">Tryb pełnej interakcji</h2>
            </div>
          </div>
          <span
            class="interaction-state-chip"
            :class="debugStatus?.enabled ? 'is-active' : 'is-inactive'"
          >
            <span />
            {{ debugStatus?.enabled ? 'Aktywny na STM32' : 'Nieaktywny' }}
          </span>
        </div>

        <div class="interaction-form">
          <label class="field">
            <span>Urządzenie serwisowane</span>
            <span class="diagnostics-input-wrap">
              <i class="pi pi-microchip" />
              <AppSelect
                v-model="selectedDeviceId"
                menu-label="Urządzenia serwisowane"
                @change="refreshSelectedDevice()"
              >
                <option v-for="device in devices" :key="device.id" :value="device.id">
                  {{ device.name }}
                </option>
              </AppSelect>
            </span>
          </label>

          <fieldset class="interaction-choice">
            <legend>Żądany stan</legend>
            <div>
              <button
                type="button"
                :class="{ 'is-selected': debug.enabled }"
                :aria-pressed="debug.enabled"
                @click="debug.enabled = true"
              >
                <i class="pi pi-play" />
                Włącz
              </button>
              <button
                type="button"
                :class="{ 'is-selected': !debug.enabled }"
                :aria-pressed="!debug.enabled"
                @click="debug.enabled = false"
              >
                <i class="pi pi-stop" />
                Wyłącz
              </button>
            </div>
          </fieldset>

          <label class="field interaction-duration">
            <span>Czas sesji</span>
            <span class="diagnostics-input-wrap">
              <i class="pi pi-clock" />
              <input v-model.number="debug.ttlMinutes" type="number" min="1" max="30" />
              <small>min</small>
            </span>
          </label>
        </div>

        <div class="interaction-current-state">
          <span><i class="pi pi-shield" /></span>
          <div>
            <strong>Stan potwierdzony przez urządzenie</strong>
            <p>
              {{
                debugStatus?.enabled ? 'Sesja interaktywna jest aktywna' : 'Standardowy tryb pracy'
              }}
              <template v-if="debugStatus?.expiresAt">
                · do {{ formatDateTime(debugStatus.expiresAt) }}
              </template>
            </p>
          </div>
        </div>

        <p v-if="interactionResult" class="interaction-message is-success">
          <i class="pi pi-check-circle" />
          {{ interactionResult }}
        </p>
        <p v-if="interactionError" class="interaction-message is-error">
          <i class="pi pi-exclamation-circle" />
          {{ interactionError }}
        </p>

        <footer class="interaction-panel-footer">
          <p>
            <i class="pi pi-info-circle" />
            Stan zmienia się dopiero po potwierdzeniu przez STM32.
          </p>
          <button
            class="primary-button"
            type="button"
            :disabled="interactionSending || !selectedDeviceId"
            @click="setDebug"
          >
            <i :class="interactionSending ? 'pi pi-spin pi-spinner' : 'pi pi-send'" />
            {{ interactionSending ? 'Wysyłanie…' : 'Wyślij polecenie' }}
          </button>
        </footer>
      </section>

      <section class="panel diagnostics-filter-panel" aria-labelledby="diagnostics-filter-title">
        <div class="diagnostics-panel-heading">
          <div class="diagnostics-panel-copy">
            <span><i class="pi pi-filter" /></span>
            <div>
              <p class="panel-kicker">Zakres danych</p>
              <h2 id="diagnostics-filter-title">Filtry logów</h2>
            </div>
          </div>
          <span class="diagnostics-result-chip">{{ logs.length }} wpisów</span>
        </div>

        <form class="diagnostics-filter-form" @submit.prevent="loadLogs()">
          <label class="field">
            <span>Urz&#261;dzenie</span>
            <span class="diagnostics-input-wrap">
              <i class="pi pi-microchip" />
              <AppSelect
                v-model="selectedDeviceId"
                menu-label="Urzadzenia diagnostyczne"
                :disabled="isLoading || devices.length === 0"
                @change="changeSelectedDevice"
              >
                <option v-for="device in devices" :key="device.id" :value="device.id">
                  {{ device.name }} - {{ device.deviceId }}
                </option>
              </AppSelect>
            </span>
          </label>

          <label class="field">
            <span>Poziom logu</span>
            <span class="diagnostics-input-wrap">
              <i class="pi pi-align-left" />
              <AppSelect v-model="filters.level" menu-label="Poziomy logowania">
                <option value="">Wszystkie poziomy</option>
                <option v-for="level in logLevelOptions" :key="level.value" :value="level.value">
                  {{ level.label }}
                </option>
              </AppSelect>
            </span>
          </label>

          <label class="field">
            <span>Liczba wpisów</span>
            <span class="diagnostics-input-wrap">
              <i class="pi pi-list" />
              <input v-model.number="filters.limit" type="number" min="1" max="1000" />
            </span>
          </label>

          <div class="diagnostics-filter-actions">
            <button
              class="secondary-button"
              type="button"
              :disabled="isLoading"
              @click="resetFilters"
            >
              <i class="pi pi-times" />
              Wyczyść
            </button>
            <button class="primary-button" type="submit" :disabled="isLoading">
              <i class="pi pi-search" />
              Zastosuj
            </button>
          </div>
        </form>
      </section>
    </div>

    <section class="panel diagnostics-feed-panel" aria-labelledby="diagnostics-feed-title">
      <div class="diagnostics-feed-header">
        <div>
          <p class="panel-kicker">Dziennik urządzenia</p>
          <h2 id="diagnostics-feed-title">Strumień diagnostyczny</h2>
          <p>Najnowsze komunikaty są wyświetlane jako pierwsze.</p>
        </div>
        <span class="diagnostics-result-chip">{{ logs.length }} rekordów</span>
      </div>

      <div v-if="logs.length" class="diagnostics-modern-feed">
        <article
          v-for="log in logs"
          :key="log.id"
          class="diagnostic-log-card"
          :class="levelInfo(log.level).tone"
        >
          <span class="diagnostic-log-icon"><i :class="levelInfo(log.level).icon" /></span>
          <div class="diagnostic-log-content">
            <div class="diagnostic-log-topline">
              <span class="diagnostic-level-badge">{{ levelInfo(log.level).label }}</span>
              <time :datetime="log.createdAt">{{ formatDateTime(log.createdAt) }}</time>
            </div>
            <p>{{ log.message }}</p>
            <span class="diagnostic-log-device">
              <i class="pi pi-microchip" />
              {{ deviceName(log.deviceId) }}
            </span>
          </div>
        </article>
      </div>

      <div v-else-if="!isLoading" class="diagnostics-empty-state">
        <span><i class="pi pi-file" /></span>
        <h3>Brak logów w wybranym zakresie</h3>
        <p>Zmień poziom filtrowania lub zaczekaj na kolejną wiadomość diagnostyczną.</p>
        <button class="secondary-button" type="button" @click="resetFilters">Wyczyść filtry</button>
      </div>
    </section>

    <IngestDeadLetterPanel />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import AppSelect from '../components/AppSelect.vue';
import IngestDeadLetterPanel from '../components/IngestDeadLetterPanel.vue';
import { api, downloadApi } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';

type LogLevel = 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'TRACE';

interface Device {
  id: string;
  deviceId: string;
  name: string;
  connectionStatus: 'ONLINE' | 'OFFLINE';
}

interface DiagnosticLog {
  id: string;
  deviceId: string;
  level: LogLevel;
  message: string;
  createdAt: string;
}

interface DebugStatus {
  enabled: boolean;
  expiresAt: string | null;
  logLevel: LogLevel;
}

interface DebugCommandResult extends DebugStatus {
  requestedEnabled: boolean;
  commandId: string;
  commandStatus: string;
  sentToAws: boolean;
  topic: string;
}

interface LevelInfo {
  value: LogLevel;
  label: string;
  icon: string;
  tone: string;
}

interface LevelCard {
  value: string;
  label: string;
  levels: LogLevel[];
  icon: string;
  tone: string;
  description: string;
}

const logLevelOptions: LevelInfo[] = [
  { value: 'ERROR', label: 'Błędy', icon: 'pi pi-times-circle', tone: 'log-error' },
  { value: 'WARN', label: 'Ostrzeżenia', icon: 'pi pi-exclamation-triangle', tone: 'log-warn' },
  { value: 'INFO', label: 'Informacje', icon: 'pi pi-info-circle', tone: 'log-info' },
  { value: 'DEBUG', label: 'Debug', icon: 'pi pi-code', tone: 'log-debug' },
  { value: 'TRACE', label: 'Trace', icon: 'pi pi-directions', tone: 'log-trace' }
];

const levelCards: LevelCard[] = [
  {
    value: 'errors',
    label: 'Błędy',
    levels: ['ERROR'],
    icon: 'pi pi-times-circle',
    tone: 'log-error',
    description: 'Wymagają analizy'
  },
  {
    value: 'warnings',
    label: 'Ostrzeżenia',
    levels: ['WARN'],
    icon: 'pi pi-exclamation-triangle',
    tone: 'log-warn',
    description: 'Potencjalne anomalie'
  },
  {
    value: 'info',
    label: 'Informacje',
    levels: ['INFO'],
    icon: 'pi pi-info-circle',
    tone: 'log-info',
    description: 'Przebieg normalnej pracy'
  },
  {
    value: 'verbose',
    label: 'Szczegółowe',
    levels: ['DEBUG', 'TRACE'],
    icon: 'pi pi-code',
    tone: 'log-debug',
    description: 'Debug i śledzenie'
  }
];

const devices = ref<Device[]>([]);
const route = useRoute();
const logs = ref<DiagnosticLog[]>([]);
const selectedDeviceId = ref('');
const debugStatus = ref<DebugStatus | null>(null);
const isLoading = ref(false);
const interactionSending = ref(false);
const interactionResult = ref('');
const interactionError = ref('');
const pageError = ref('');
const debug = reactive({
  enabled: true,
  ttlMinutes: 5
});
const filters = reactive({
  level: '',
  limit: 200
});

const errorCount = computed(() => levelCount(['ERROR']));
const warningCount = computed(() => levelCount(['WARN']));
const selectedDeviceName = computed(() =>
  selectedDeviceId.value ? deviceName(selectedDeviceId.value) : 'Brak urządzenia'
);
const latestLog = computed(() => logs.value[0]);
const latestLogLabel = computed(() =>
  latestLog.value
    ? `Ostatni wpis ${formatTime(latestLog.value.createdAt)}`
    : 'Brak wpisów w zakresie'
);

function levelInfo(level: LogLevel): LevelInfo {
  return logLevelOptions.find((item) => item.value === level) ?? logLevelOptions[2];
}

function levelCount(levels: LogLevel[]) {
  return logs.value.filter((log) => levels.includes(log.level)).length;
}

function logsPath() {
  const params = new URLSearchParams();
  if (selectedDeviceId.value) params.set('deviceId', selectedDeviceId.value);
  if (filters.level) params.set('level', filters.level);
  filters.limit = Math.min(1000, Math.max(1, Number(filters.limit) || 200));
  params.set('limit', String(filters.limit));
  return `/diagnostics/logs?${params.toString()}`;
}

async function loadLogs(showLoading = true) {
  if (showLoading) isLoading.value = true;
  pageError.value = '';
  try {
    logs.value = await api<DiagnosticLog[]>(logsPath());
  } catch (loadError) {
    pageError.value =
      loadError instanceof Error ? loadError.message : 'Nie udało się pobrać logów.';
  } finally {
    if (showLoading) isLoading.value = false;
  }
}

async function loadDebug() {
  if (!selectedDeviceId.value) {
    debugStatus.value = null;
    return;
  }
  debugStatus.value = await api<DebugStatus>(
    `/diagnostics/devices/${selectedDeviceId.value}/debug`
  );
}

async function refreshSelectedDevice(showLoading = true) {
  if (!selectedDeviceId.value) return;
  if (showLoading) isLoading.value = true;
  pageError.value = '';
  interactionResult.value = '';
  interactionError.value = '';
  try {
    const [statusResult, logResult] = await Promise.all([
      api<DebugStatus>(`/diagnostics/devices/${selectedDeviceId.value}/debug`),
      api<DiagnosticLog[]>(logsPath())
    ]);
    debugStatus.value = statusResult;
    logs.value = logResult;
  } catch (loadError) {
    pageError.value =
      loadError instanceof Error ? loadError.message : 'Nie udało się pobrać diagnostyki.';
  } finally {
    if (showLoading) isLoading.value = false;
  }
}

async function setDebug() {
  if (!selectedDeviceId.value) return;
  interactionSending.value = true;
  interactionResult.value = '';
  interactionError.value = '';
  try {
    const result = await api<DebugCommandResult>(
      `/diagnostics/devices/${selectedDeviceId.value}/debug`,
      {
        method: 'PATCH',
        body: JSON.stringify(debug)
      }
    );
    interactionResult.value = result.sentToAws
      ? `Wysłano ${result.commandId}; oczekiwanie na potwierdzenie STM32.`
      : `Zapisano ${result.commandId}, ale połączenie z AWS IoT jest niedostępne.`;
    await loadLogs(false);
  } catch (setError) {
    interactionError.value =
      setError instanceof Error ? setError.message : 'Nie udało się zmienić trybu interakcji.';
  } finally {
    interactionSending.value = false;
  }
}

async function resetFilters() {
  filters.level = '';
  filters.limit = 200;
  await loadLogs();
}

async function exportDiagnostics() {
  if (!selectedDeviceId.value) return;
  try {
    await downloadApi(
      `/exports?resource=diagnostics&format=csv&deviceId=${encodeURIComponent(selectedDeviceId.value)}`
    );
  } catch (exportError) {
    pageError.value =
      exportError instanceof Error
        ? exportError.message
        : 'Nie udało się wyeksportować diagnostyki.';
  }
}

async function changeSelectedDevice() {
  await refreshSelectedDevice();
}

async function loadInitialData() {
  isLoading.value = true;
  pageError.value = '';
  try {
    devices.value = await api<Device[]>('/devices');
    const requestedId = typeof route.query.deviceId === 'string' ? route.query.deviceId : '';
    selectedDeviceId.value =
      devices.value.find((device) => device.id === requestedId)?.id ??
      devices.value.find((device) => device.connectionStatus === 'ONLINE')?.id ??
      devices.value[0]?.id ??
      '';
    if (selectedDeviceId.value) {
      await Promise.all([loadDebug(), loadLogs(false)]);
    }
  } catch (loadError) {
    pageError.value =
      loadError instanceof Error ? loadError.message : 'Nie udało się uruchomić diagnostyki.';
  } finally {
    isLoading.value = false;
  }
}

function deviceName(id: string) {
  return devices.value.find((device) => device.id === id)?.name ?? id;
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date(value));
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('pl-PL', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value));
}

onMounted(loadInitialData);
useRealtimeRefresh(['iot.diagnostic'], () => loadLogs(false));
useRealtimeRefresh(['iot.status'], () => refreshSelectedDevice(false));
</script>

<style src="../diagnostics.css"></style>
