<template>
  <section class="telemetry-page" :class="{ 'is-loading': isLoading }" :aria-busy="isLoading">
    <header class="telemetry-overview">
      <div class="telemetry-overview-copy">
        <div class="telemetry-overview-meta">
          <span class="telemetry-live-chip">
            <span />
            {{ telemetry.length ? 'Dane dostępne' : 'Oczekiwanie na dane' }}
          </span>
          <span>{{ timeRangeLabel }}</span>
        </div>
        <p class="eyebrow">Strumień pomiarowy</p>
        <h2>Telemetria urządzeń</h2>
        <p>
          Obserwuj kondycję urządzeń, porównuj trendy i szybko zawężaj dane do interesującego Cię
          pomiaru.
        </p>
        <div class="toolbar">
          <button class="primary-button" type="button" :disabled="isLoading" @click="loadAll()">
            <i :class="isLoading ? 'pi pi-spin pi-spinner' : 'pi pi-refresh'" />
            {{ isLoading ? 'Pobieranie…' : 'Odśwież dane' }}
          </button>
          <button class="secondary-button" type="button" @click="exportTelemetry">
            <i class="pi pi-download" /> Eksport CSV
          </button>
        </div>
      </div>

      <div class="telemetry-overview-stats" aria-label="Podsumowanie telemetrii">
        <div>
          <span>Próbki</span>
          <strong>{{ telemetry.length }}</strong>
          <small>w bieżącym widoku</small>
        </div>
        <div>
          <span>Urządzenia</span>
          <strong>{{ visibleDeviceCount }}</strong>
          <small>źródła danych</small>
        </div>
        <div>
          <span>Parametry</span>
          <strong>{{ visibleMetricCount }}</strong>
          <small>aktywne serie</small>
        </div>
        <div>
          <span>Ostatni pomiar</span>
          <strong class="telemetry-time-stat">{{ latestTime }}</strong>
          <small>{{ latestDate }}</small>
        </div>
      </div>
    </header>

    <div v-if="error" class="telemetry-alert" role="alert">
      <div>
        <i class="pi pi-exclamation-triangle" />
        <span>{{ error }}</span>
      </div>
      <button class="secondary-button compact-button" type="button" @click="loadAll()">
        Spróbuj ponownie
      </button>
    </div>

    <section class="telemetry-latest-section" aria-labelledby="telemetry-latest-title">
      <div class="telemetry-section-heading">
        <div>
          <p class="panel-kicker">Najnowsze odczyty</p>
          <h2 id="telemetry-latest-title">Aktualny obraz parametrów</h2>
        </div>
        <span>Po jednym najnowszym pomiarze dla każdego parametru</span>
      </div>

      <div v-if="latestReadings.length" class="telemetry-metric-grid">
        <article
          v-for="entry in latestReadings"
          :key="entry.metric"
          class="telemetry-metric-card"
          :class="metricInfo(entry.metric).tone"
        >
          <div class="telemetry-metric-topline">
            <span class="telemetry-metric-icon">
              <i :class="metricInfo(entry.metric).icon" />
            </span>
            <span class="telemetry-metric-status">
              <span />
              Aktualne
            </span>
          </div>
          <span class="telemetry-metric-label">{{ metricInfo(entry.metric).label }}</span>
          <strong>
            {{ formatNumber(entry.value) }}
            <small>{{ entry.unit }}</small>
          </strong>
          <footer>
            <span>{{ deviceName(entry.deviceId) }}</span>
            <time :datetime="entry.recordedAt">{{ formatTime(entry.recordedAt) }}</time>
          </footer>
        </article>
      </div>

      <div v-else-if="!isLoading" class="telemetry-empty-state">
        <span><i class="pi pi-chart-line" /></span>
        <h3>Brak pomiarów</h3>
        <p>Zmień filtry albo poczekaj na pierwszą wiadomość telemetryczną.</p>
      </div>
    </section>

    <section class="panel telemetry-filter-panel" aria-labelledby="telemetry-filter-title">
      <div class="telemetry-filter-heading">
        <div class="telemetry-filter-copy">
          <span><i class="pi pi-filter" /></span>
          <div>
            <p class="panel-kicker">Zakres danych</p>
            <h2 id="telemetry-filter-title">Filtry widoku</h2>
          </div>
        </div>
        <span class="telemetry-result-count">{{ telemetry.length }} wyników</span>
      </div>

      <form class="telemetry-filter-form" @submit.prevent="loadTelemetry()">
        <label class="field">
          <span>Urządzenie</span>
          <span class="telemetry-input-wrap">
            <i class="pi pi-microchip" />
            <AppSelect v-model="filters.deviceId" menu-label="Urządzenia">
              <option value="">Wszystkie urządzenia</option>
              <option v-for="device in devices" :key="device.id" :value="device.id">
                {{ device.name }}
              </option>
            </AppSelect>
          </span>
        </label>

        <label class="field">
          <span>Typ pomiaru</span>
          <span class="telemetry-input-wrap">
            <i class="pi pi-chart-line" />
            <AppSelect v-model="filters.type" menu-label="Typy pomiaru">
              <option value="">Wszystkie parametry</option>
              <option v-for="metric in metricOptions" :key="metric.value" :value="metric.value">
                {{ metric.label }}
              </option>
            </AppSelect>
          </span>
        </label>

        <label class="field telemetry-limit-field">
          <span>Liczba próbek</span>
          <span class="telemetry-input-wrap">
            <i class="pi pi-list" />
            <input v-model.number="filters.limit" type="number" min="1" max="500" />
          </span>
        </label>

        <div class="telemetry-filter-actions">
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

    <section class="panel telemetry-chart-panel" aria-labelledby="telemetry-chart-title">
      <div class="telemetry-chart-header">
        <div>
          <p class="panel-kicker">Analiza trendu</p>
          <h2 id="telemetry-chart-title">Historia pomiarów</h2>
          <p>{{ chartDescription }}</p>
        </div>
        <div class="telemetry-chart-badges">
          <span><i class="pi pi-circle-fill" /> {{ chartSeriesCount }} serie</span>
          <span><i class="pi pi-clock" /> Oś czasu</span>
        </div>
      </div>

      <div v-if="telemetry.length" class="telemetry-chart-wrap">
        <TelemetryTrendChart :option="chartOption" :description="chartDescription" />
      </div>
      <div v-else class="telemetry-chart-empty">
        <i class="pi pi-chart-line" />
        <span>Wykres pojawi się po odebraniu danych.</span>
      </div>
    </section>

    <section class="panel telemetry-table-panel" aria-labelledby="telemetry-table-title">
      <div class="telemetry-table-header">
        <div>
          <p class="panel-kicker">Dane źródłowe</p>
          <h2 id="telemetry-table-title">Rejestr odczytów</h2>
          <p>Najświeższe próbki są wyświetlane jako pierwsze.</p>
        </div>
        <span class="telemetry-table-count">{{ telemetry.length }} rekordów</span>
      </div>

      <div v-if="telemetry.length" class="telemetry-table-scroll">
        <table class="telemetry-table">
          <caption class="sr-only">
            Rejestr odczytów telemetrycznych. Najświeższe próbki są wyświetlane jako pierwsze.
          </caption>
          <thead>
            <tr>
              <th>Urządzenie</th>
              <th>Parametr</th>
              <th>Wartość</th>
              <th>Czas pomiaru</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in sortedTelemetry" :key="entry.id">
              <td data-label="Urządzenie">
                <span class="telemetry-device-cell">
                  <span><i class="pi pi-microchip" /></span>
                  <strong>{{ deviceName(entry.deviceId) }}</strong>
                </span>
              </td>
              <td data-label="Parametr">
                <span class="telemetry-metric-chip" :class="metricInfo(entry.metric).tone">
                  <i :class="metricInfo(entry.metric).icon" />
                  {{ metricInfo(entry.metric).label }}
                </span>
              </td>
              <td data-label="Wartość">
                <strong class="telemetry-reading">
                  {{ formatNumber(entry.value) }} <small>{{ entry.unit }}</small>
                </strong>
              </td>
              <td data-label="Czas pomiaru">
                <time :datetime="entry.recordedAt" class="telemetry-date-cell">
                  <strong>{{ formatTime(entry.recordedAt) }}</strong>
                  <span>{{ formatDate(entry.recordedAt) }}</span>
                </time>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-else-if="!isLoading" class="telemetry-empty-state telemetry-table-empty">
        <span><i class="pi pi-inbox" /></span>
        <h3>Brak rekordów dla wybranego zakresu</h3>
        <p>Wyczyść filtry, aby wrócić do pełnego strumienia danych.</p>
        <button class="secondary-button" type="button" @click="resetFilters">Wyczyść filtry</button>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import type { EChartsOption } from 'echarts';
import { computed, defineAsyncComponent, onMounted, reactive, ref } from 'vue';
import AppSelect from '../components/AppSelect.vue';
import { api, downloadApi } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';

const TelemetryTrendChart = defineAsyncComponent(
  () => import('../components/TelemetryTrendChart.vue')
);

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

interface TelemetryEntry {
  id: string;
  deviceId: string;
  metric: string;
  value: number;
  unit: string;
  recordedAt: string;
}

interface MetricInfo {
  value: string;
  label: string;
  icon: string;
  tone: string;
}

const baseMetricOptions: MetricInfo[] = [
  { value: 'temperature', label: 'Temperatura', icon: 'pi pi-sun', tone: 'metric-temperature' },
  { value: 'humidity', label: 'Wilgotność', icon: 'pi pi-cloud', tone: 'metric-humidity' },
  { value: 'voltage', label: 'Napięcie', icon: 'pi pi-bolt', tone: 'metric-voltage' },
  { value: 'current', label: 'Prąd', icon: 'pi pi-wave-pulse', tone: 'metric-current' },
  { value: 'signal', label: 'Sygnał', icon: 'pi pi-wifi', tone: 'metric-signal' }
];

const devices = ref<Device[]>([]);
const telemetry = ref<TelemetryEntry[]>([]);
const isLoading = ref(false);
const error = ref('');
const filters = reactive({
  deviceId: '',
  type: '',
  limit: 120
});

const metricOptions = computed<MetricInfo[]>(() => {
  const metrics = new Map(baseMetricOptions.map((metric) => [metric.value, metric]));
  for (const device of devices.value) {
    for (const capability of device.capabilities?.metrics ?? []) {
      if (!metrics.has(capability.id)) {
        metrics.set(capability.id, {
          value: capability.id,
          label: capability.label || capability.id,
          icon: capability.bus === 'I2C' || capability.bus === 'SPI' ? 'pi pi-box' : 'pi pi-gauge',
          tone: 'metric-generic'
        });
      }
    }
  }
  for (const entry of telemetry.value) {
    if (!metrics.has(entry.metric)) {
      metrics.set(entry.metric, {
        value: entry.metric,
        label: entry.metric,
        icon: 'pi pi-gauge',
        tone: 'metric-generic'
      });
    }
  }
  return [...metrics.values()];
});

const sortedTelemetry = computed(() =>
  [...telemetry.value].sort(
    (left, right) => new Date(right.recordedAt).getTime() - new Date(left.recordedAt).getTime()
  )
);

const visibleDeviceCount = computed(
  () => new Set(telemetry.value.map((entry) => entry.deviceId)).size
);
const visibleMetricCount = computed(
  () => new Set(telemetry.value.map((entry) => entry.metric)).size
);

const latestReadings = computed(() => {
  const latest = new Map<string, TelemetryEntry>();
  for (const entry of sortedTelemetry.value) {
    if (!latest.has(entry.metric)) latest.set(entry.metric, entry);
  }

  return metricOptions.value
    .map((metric) => latest.get(metric.value))
    .filter((entry): entry is TelemetryEntry => Boolean(entry));
});

const latestEntry = computed(() => sortedTelemetry.value[0]);
const latestTime = computed(() =>
  latestEntry.value ? formatTime(latestEntry.value.recordedAt) : '—'
);
const latestDate = computed(() =>
  latestEntry.value ? formatDate(latestEntry.value.recordedAt) : 'brak pomiarów'
);

const timeRangeLabel = computed(() => {
  if (!sortedTelemetry.value.length) return 'Brak aktywnego zakresu';
  const newest = sortedTelemetry.value[0];
  const oldest = sortedTelemetry.value.at(-1);
  if (!newest || !oldest) return 'Brak aktywnego zakresu';
  return `${formatTime(oldest.recordedAt)}–${formatTime(newest.recordedAt)}`;
});

const chartSeriesCount = computed(() => {
  const groups = new Set(telemetry.value.map((entry) => `${entry.deviceId}:${entry.metric}`));
  return groups.size;
});

const chartDescription = computed(() => {
  const device = filters.deviceId ? deviceName(filters.deviceId) : 'wszystkich urządzeń';
  const metric = filters.type
    ? metricInfo(filters.type).label.toLowerCase()
    : 'wszystkich parametrów';
  return `Trend ${metric} dla ${device}.`;
});

const chartOption = computed<EChartsOption>(() => {
  const groups = new Map<string, TelemetryEntry[]>();
  for (const entry of telemetry.value) {
    const key = `${deviceName(entry.deviceId)} · ${metricInfo(entry.metric).label}`;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }

  return {
    animationDuration: 450,
    color: ['#10a392', '#3578e5', '#e19a36', '#c75462', '#7656c9', '#23a06b'],
    tooltip: {
      trigger: 'axis',
      backgroundColor: '#11252c',
      borderWidth: 0,
      textStyle: { color: '#f4fffd' }
    },
    legend: {
      top: 4,
      left: 8,
      type: 'scroll',
      icon: 'roundRect',
      itemWidth: 16,
      itemHeight: 6,
      textStyle: { color: '#52666c', fontWeight: 600 }
    },
    grid: {
      top: 58,
      left: 50,
      right: 24,
      bottom: 46,
      outerBoundsMode: 'same',
      outerBoundsContain: 'axisLabel'
    },
    xAxis: {
      type: 'time',
      axisLine: { lineStyle: { color: '#cbd9d6' } },
      axisLabel: { color: '#718489', hideOverlap: true },
      splitLine: { show: false }
    },
    yAxis: {
      type: 'value',
      name: filters.type ? metricInfo(filters.type).label : 'Wartość',
      nameTextStyle: { color: '#718489', padding: [0, 0, 8, 0] },
      axisLabel: { color: '#718489' },
      splitLine: { lineStyle: { color: '#e7efed', type: 'dashed' } }
    },
    series: Array.from(groups.entries()).map(([name, entries]) => ({
      name,
      type: 'line',
      smooth: 0.28,
      showSymbol: entries.length < 18,
      symbolSize: 6,
      lineStyle: { width: 2.5 },
      emphasis: { focus: 'series' },
      data: entries
        .slice()
        .sort(
          (left, right) =>
            new Date(left.recordedAt).getTime() - new Date(right.recordedAt).getTime()
        )
        .map((entry) => [new Date(entry.recordedAt).getTime(), entry.value])
    }))
  };
});

function metricInfo(metric: string): MetricInfo {
  return (
    metricOptions.value.find((item) => item.value === metric) ?? {
      value: metric,
      label: metric,
      icon: 'pi pi-circle',
      tone: 'metric-generic'
    }
  );
}

function telemetryPath() {
  const params = new URLSearchParams();
  if (filters.deviceId) params.set('deviceId', filters.deviceId);
  if (filters.type) params.set('type', filters.type);
  filters.limit = Math.min(500, Math.max(1, Number(filters.limit) || 120));
  params.set('limit', String(filters.limit));
  return `/telemetry?${params.toString()}`;
}

async function loadTelemetry(showLoading = true) {
  if (showLoading) isLoading.value = true;
  error.value = '';
  try {
    telemetry.value = await api<TelemetryEntry[]>(telemetryPath());
  } catch (loadError) {
    error.value =
      loadError instanceof Error ? loadError.message : 'Nie udało się pobrać telemetrii.';
  } finally {
    if (showLoading) isLoading.value = false;
  }
}

async function loadAll(showLoading = true) {
  if (showLoading) isLoading.value = true;
  error.value = '';
  try {
    const [deviceResult, telemetryResult] = await Promise.all([
      api<Device[]>('/devices'),
      api<TelemetryEntry[]>(telemetryPath())
    ]);
    devices.value = deviceResult;
    telemetry.value = telemetryResult;
  } catch (loadError) {
    error.value =
      loadError instanceof Error ? loadError.message : 'Nie udało się pobrać telemetrii.';
  } finally {
    if (showLoading) isLoading.value = false;
  }
}

async function exportTelemetry() {
  const params = new URLSearchParams({ resource: 'telemetry', format: 'csv' });
  if (filters.deviceId) params.set('deviceId', filters.deviceId);
  try {
    await downloadApi(`/exports?${params.toString()}`);
  } catch (exportError) {
    error.value =
      exportError instanceof Error
        ? exportError.message
        : 'Nie udało się wyeksportować telemetrii.';
  }
}

async function resetFilters() {
  filters.deviceId = '';
  filters.type = '';
  filters.limit = 120;
  await loadTelemetry();
}

async function refreshLiveData() {
  await loadAll(false);
}

function deviceName(id: string) {
  return devices.value.find((device) => device.id === id)?.name ?? id;
}

function formatNumber(value: number) {
  return new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2 }).format(value);
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date(value));
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('pl-PL', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  }).format(new Date(value));
}

onMounted(() => loadAll());
useRealtimeRefresh(['iot.status', 'iot.telemetry', 'iot.capabilities'], refreshLiveData);
</script>

<style src="../telemetry.css"></style>
