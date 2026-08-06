<template>
  <section class="dashboard-page" :class="{ 'is-loading': loading }">
    <section class="dashboard-command" aria-labelledby="dashboard-heading">
      <div class="dashboard-command-copy">
        <div class="dashboard-command-meta">
          <span class="live-indicator" :class="fleetStatusTone">
            <span class="live-indicator-dot" aria-hidden="true" />
            {{ fleetStatusLabel }}
          </span>
          <span class="dashboard-context">
            <i class="pi pi-sync" aria-hidden="true" />
            Aktualizacje w czasie rzeczywistym
          </span>
        </div>

        <p class="eyebrow">Centrum operacyjne</p>
        <h2 id="dashboard-heading">Przegląd floty</h2>
        <p class="dashboard-lead">
          Jedno miejsce do monitorowania urządzeń, reagowania na alarmy i prowadzenia bezpiecznych
          operacji serwisowych.
        </p>

        <div class="dashboard-hero-actions">
          <RouterLink class="primary-button" to="/devices">
            <i class="pi pi-microchip" aria-hidden="true" />
            Otwórz urządzenia
          </RouterLink>
          <RouterLink class="secondary-button" to="/events">
            <i class="pi pi-bell" aria-hidden="true" />
            Sprawdź alarmy
          </RouterLink>
        </div>
      </div>

      <aside class="fleet-pulse-card" aria-label="Dostępność floty">
        <div class="fleet-pulse-header">
          <div>
            <span class="fleet-pulse-kicker">Dostępność</span>
            <strong>Dostępność urządzeń</strong>
          </div>
          <i class="pi pi-wave-pulse" aria-hidden="true" />
        </div>

        <div
          class="fleet-ring"
          :style="fleetRingStyle"
          role="progressbar"
          aria-label="Urządzenia online"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="onlinePercent"
        >
          <div class="fleet-ring-core">
            <strong>{{ onlinePercent }}%</strong>
            <span>online</span>
          </div>
        </div>

        <div class="fleet-pulse-footer">
          <span><i class="fleet-legend-dot is-online" />{{ onlineDevices }} online</span>
          <span>
            <i class="fleet-legend-dot is-offline" />
            {{ summary?.devicesOffline ?? 0 }} offline
          </span>
        </div>
      </aside>
    </section>

    <div v-if="dashboardError" class="dashboard-alert" role="alert">
      <div>
        <i class="pi pi-exclamation-circle" aria-hidden="true" />
        <span>{{ dashboardError }}</span>
      </div>
      <button type="button" class="secondary-button" @click="loadDashboard">
        Spróbuj ponownie
      </button>
    </div>

    <section class="dashboard-section" aria-labelledby="overview-heading">
      <div class="dashboard-section-heading">
        <div>
          <p class="eyebrow">Przegląd</p>
          <h2 id="overview-heading">Sytuacja operacyjna</h2>
        </div>
        <span class="dashboard-section-note">Kliknij kartę, aby przejść do szczegółów</span>
      </div>

      <div class="dashboard-kpi-grid" aria-label="Podsumowanie dashboardu" :aria-busy="loading">
        <RouterLink
          v-for="card in kpiCards"
          :key="card.label"
          class="dashboard-kpi"
          :class="card.tone"
          :to="card.to"
          :aria-label="`${card.label}: ${card.value}. ${card.hint}`"
        >
          <div class="dashboard-kpi-topline">
            <span class="dashboard-kpi-icon">
              <i :class="card.icon" aria-hidden="true" />
            </span>
            <i class="pi pi-arrow-up-right dashboard-kpi-arrow" aria-hidden="true" />
          </div>
          <span class="dashboard-kpi-label">{{ card.label }}</span>
          <strong>{{ card.value }}</strong>
          <small>{{ card.hint }}</small>
        </RouterLink>
      </div>
    </section>

    <section class="dashboard-layout">
      <section class="panel dashboard-health">
        <div class="panel-header">
          <div>
            <p class="panel-kicker">Stan bieżący</p>
            <h2>Kondycja floty</h2>
            <p class="muted">{{ fleetStatusText }}</p>
          </div>
          <StatusBadge :label="fleetStatusBadge" />
        </div>

        <div
          class="fleet-meter"
          role="progressbar"
          aria-label="Procent urządzeń online"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="onlinePercent"
        >
          <span class="fleet-meter-online" :style="{ width: `${onlinePercent}%` }" />
          <span class="fleet-meter-offline" :style="{ width: `${offlinePercent}%` }" />
        </div>

        <div class="fleet-breakdown">
          <div>
            <span class="muted">Online</span>
            <strong>{{ onlineDevices }}</strong>
            <small>połączone teraz</small>
          </div>
          <div>
            <span class="muted">Offline</span>
            <strong>{{ summary?.devicesOffline ?? 0 }}</strong>
            <small>do sprawdzenia</small>
          </div>
          <div>
            <span class="muted">Aktywne</span>
            <strong>{{ summary?.devicesActive ?? 0 }}</strong>
            <small>w eksploatacji</small>
          </div>
        </div>

        <div class="quick-actions-header">
          <span>Szybkie działania</span>
          <small>Najczęstsze ścieżki operatora</small>
        </div>
        <div class="quick-actions">
          <RouterLink to="/telemetry">
            <span class="quick-action-icon"><i class="pi pi-chart-line" aria-hidden="true" /></span>
            <span><strong>Telemetria</strong><small>Odczyty i wykresy</small></span>
            <i class="pi pi-chevron-right" aria-hidden="true" />
          </RouterLink>
          <RouterLink to="/events">
            <span class="quick-action-icon"><i class="pi pi-bell" aria-hidden="true" /></span>
            <span><strong>Alarmy</strong><small>Zdarzenia priorytetowe</small></span>
            <i class="pi pi-chevron-right" aria-hidden="true" />
          </RouterLink>
          <RouterLink to="/configuration">
            <span class="quick-action-icon"><i class="pi pi-sliders-h" aria-hidden="true" /></span>
            <span><strong>Konfiguracja</strong><small>Device Shadow</small></span>
            <i class="pi pi-chevron-right" aria-hidden="true" />
          </RouterLink>
          <RouterLink to="/provisioning">
            <span class="quick-action-icon"><i class="pi pi-key" aria-hidden="true" /></span>
            <span><strong>Provisioning</strong><small>Tożsamość urządzeń</small></span>
            <i class="pi pi-chevron-right" aria-hidden="true" />
          </RouterLink>
        </div>
      </section>

      <section class="panel telemetry-snapshot">
        <div class="panel-header">
          <div>
            <p class="panel-kicker">Live telemetry</p>
            <h2>Ostatnie odczyty</h2>
            <p class="muted">Najnowsze dane z urządzeń.</p>
          </div>
          <RouterLink class="icon-button" to="/telemetry" title="Otwórz telemetrię">
            <i class="pi pi-arrow-up-right" aria-hidden="true" />
          </RouterLink>
        </div>

        <div v-if="latestTelemetry.length" class="telemetry-list">
          <RouterLink
            v-for="entry in latestTelemetry"
            :key="entry.id"
            class="telemetry-row"
            to="/telemetry"
          >
            <span class="telemetry-icon">
              <i :class="metricIcon(entry.metric)" aria-hidden="true" />
            </span>
            <div>
              <strong>{{ readableMetric(entry.metric) }}</strong>
              <span class="muted">{{ formatTime(entry.recordedAt) }}</span>
            </div>
            <strong class="telemetry-value">
              {{ entry.value }}
              <small>{{ entry.unit }}</small>
            </strong>
          </RouterLink>
        </div>
        <p v-else class="empty-state">Brak danych telemetrycznych.</p>
      </section>
    </section>

    <section class="dashboard-layout dashboard-layout-secondary">
      <section class="panel">
        <div class="panel-header">
          <div>
            <p class="panel-kicker">Do obsługi</p>
            <h2>Priorytetowe zdarzenia</h2>
            <p class="muted">Alarmy i zdarzenia wymagające uwagi.</p>
          </div>
          <RouterLink class="secondary-button compact-button" to="/events">
            Wszystkie
            <i class="pi pi-arrow-right" aria-hidden="true" />
          </RouterLink>
        </div>

        <div v-if="recentEvents.length" class="event-feed">
          <RouterLink
            v-for="event in recentEvents"
            :key="event.id"
            class="event-row"
            :class="eventToneClass(event.severity)"
            to="/events"
          >
            <div class="event-main">
              <StatusBadge :label="event.severity" />
              <strong>{{ event.code }}</strong>
              <span>{{ event.message }}</span>
            </div>
            <div class="event-meta">
              <StatusBadge :label="event.status" />
              <span class="muted">{{ formatTime(event.createdAt) }}</span>
            </div>
          </RouterLink>
        </div>
        <p v-else class="empty-state">Brak ostatnich zdarzeń.</p>
      </section>

      <section class="panel">
        <div class="panel-header">
          <div>
            <p class="panel-kicker">Operacje serwisowe</p>
            <h2>Aktywne joby</h2>
            <p class="muted">Postęp zadań wykonywanych przez urządzenia.</p>
          </div>
          <RouterLink class="secondary-button compact-button" to="/jobs">
            Joby
            <i class="pi pi-arrow-right" aria-hidden="true" />
          </RouterLink>
        </div>

        <div v-if="activeJobs.length" class="jobs-list">
          <RouterLink v-for="job in activeJobs" :key="job.id" class="job-row" to="/jobs">
            <div class="job-row-header">
              <div>
                <strong>{{ readableJobType(job.type) }}</strong>
                <span class="muted">{{ job.firmwareVersion ?? 'Operacja serwisowa' }}</span>
              </div>
              <StatusBadge :label="job.status" />
            </div>
            <div
              class="job-progress"
              role="progressbar"
              aria-label="Postęp joba"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-valuenow="job.progressPercent"
            >
              <span :style="{ width: `${job.progressPercent}%` }" />
            </div>
            <div class="job-row-footer">
              <span>
                <strong>{{ job.progressPercent }}%</strong>
                wykonania
              </span>
              <span class="muted">Integralność: {{ job.integrityStatus }}</span>
            </div>
          </RouterLink>
        </div>
        <p v-else class="empty-state">Brak aktywnych jobów.</p>
      </section>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import StatusBadge from '../components/StatusBadge.vue';
import { api } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';

interface TelemetryEntry {
  id: string;
  metric: string;
  value: number;
  unit: string;
  recordedAt: string;
}

interface EventEntry {
  id: string;
  severity: string;
  code: string;
  message: string;
  status: string;
  createdAt: string;
}

interface JobEntry {
  id: string;
  type: string;
  status: string;
  progressPercent: number;
  firmwareVersion?: string;
  integrityStatus: string;
}

interface DashboardSummary {
  devicesTotal: number;
  devicesActive: number;
  devicesOffline: number;
  criticalEvents: number;
  activeJobs: number;
  latestTelemetry: TelemetryEntry[];
  recentEvents: EventEntry[];
  jobs: JobEntry[];
}

interface KpiCard {
  label: string;
  value: number;
  hint: string;
  icon: string;
  tone: string;
  to: string;
}

const summary = ref<DashboardSummary | null>(null);
const loading = ref(true);
const dashboardError = ref('');

const onlineDevices = computed(() =>
  Math.max((summary.value?.devicesTotal ?? 0) - (summary.value?.devicesOffline ?? 0), 0)
);

const onlinePercent = computed(() => {
  const total = summary.value?.devicesTotal ?? 0;
  return total ? Math.round((onlineDevices.value / total) * 100) : 0;
});

const offlinePercent = computed(() => {
  const total = summary.value?.devicesTotal ?? 0;
  return total ? Math.round(((summary.value?.devicesOffline ?? 0) / total) * 100) : 0;
});

const fleetRingStyle = computed<Record<string, string>>(() => ({
  '--online-angle': `${onlinePercent.value * 3.6}deg`
}));

const fleetStatusBadge = computed(() => {
  if ((summary.value?.criticalEvents ?? 0) > 0) {
    return 'CRITICAL';
  }
  if ((summary.value?.devicesOffline ?? 0) > 0) {
    return 'WARNING';
  }
  return 'ONLINE';
});

const fleetStatusLabel = computed(() => {
  if (loading.value) return 'Synchronizacja';
  if (fleetStatusBadge.value === 'ONLINE') return 'System operacyjny';
  if (fleetStatusBadge.value === 'WARNING') return 'Wymaga uwagi';
  return 'Zdarzenie krytyczne';
});

const fleetStatusTone = computed(() => ({
  'is-good': fleetStatusBadge.value === 'ONLINE',
  'is-warning': fleetStatusBadge.value === 'WARNING',
  'is-critical': fleetStatusBadge.value === 'CRITICAL'
}));

const fleetStatusText = computed(() => {
  if (!summary.value?.devicesTotal) {
    return 'Dodaj pierwsze urządzenie, żeby rozpocząć monitoring.';
  }
  if (summary.value.criticalEvents > 0) {
    return 'Wykryto zdarzenia krytyczne. Najpierw sprawdź alarmy.';
  }
  if (summary.value.devicesOffline > 0) {
    return 'Część urządzeń jest offline. Sprawdź łączność z AWS IoT.';
  }
  return 'Flota pracuje stabilnie. Wszystkie urządzenia są dostępne.';
});

const kpiCards = computed<KpiCard[]>(() => [
  {
    label: 'Urządzenia',
    value: summary.value?.devicesTotal ?? 0,
    hint: `${onlinePercent.value}% online`,
    icon: 'pi pi-microchip',
    tone: 'kpi-blue',
    to: '/devices'
  },
  {
    label: 'Aktywne',
    value: summary.value?.devicesActive ?? 0,
    hint: 'gotowe do obsługi',
    icon: 'pi pi-check-circle',
    tone: 'kpi-green',
    to: '/devices'
  },
  {
    label: 'Offline',
    value: summary.value?.devicesOffline ?? 0,
    hint: 'wymaga sprawdzenia',
    icon: 'pi pi-wifi',
    tone: summary.value?.devicesOffline ? 'kpi-amber' : 'kpi-muted',
    to: '/devices'
  },
  {
    label: 'Krytyczne',
    value: summary.value?.criticalEvents ?? 0,
    hint: 'ostatnie zdarzenia',
    icon: 'pi pi-exclamation-triangle',
    tone: summary.value?.criticalEvents ? 'kpi-red' : 'kpi-muted',
    to: '/events'
  },
  {
    label: 'Joby',
    value: summary.value?.activeJobs ?? 0,
    hint: 'aktywnie wykonywane',
    icon: 'pi pi-briefcase',
    tone: 'kpi-teal',
    to: '/jobs'
  }
]);

const latestTelemetry = computed(() => summary.value?.latestTelemetry.slice(0, 8) ?? []);
const recentEvents = computed(() => summary.value?.recentEvents.slice(0, 6) ?? []);
const activeJobs = computed(() => summary.value?.jobs.slice(0, 4) ?? []);

function readableMetric(metric: string) {
  const labels: Record<string, string> = {
    temperature: 'Temperatura',
    humidity: 'Wilgotność',
    voltage: 'Napięcie',
    current: 'Prąd',
    signal: 'Sygnał'
  };
  return labels[metric] ?? metric;
}

function metricIcon(metric: string) {
  const icons: Record<string, string> = {
    temperature: 'pi pi-sun',
    humidity: 'pi pi-cloud',
    voltage: 'pi pi-bolt',
    current: 'pi pi-chart-line',
    signal: 'pi pi-wifi'
  };
  return icons[metric] ?? 'pi pi-chart-line';
}

function readableJobType(type: string) {
  const labels: Record<string, string> = {
    FIRMWARE_UPDATE: 'Aktualizacja firmware',
    SERVICE_OPERATION: 'Operacja serwisowa',
    CONFIG_SYNC: 'Synchronizacja konfiguracji',
    REBOOT: 'Restart urządzenia'
  };
  return labels[type] ?? type;
}

function eventToneClass(severity: string) {
  return {
    'event-critical': severity === 'CRITICAL',
    'event-alarm': severity === 'ALARM',
    'event-warning': severity === 'WARNING'
  };
}

function formatTime(value: string) {
  return new Date(value).toLocaleString('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit'
  });
}

async function loadDashboard() {
  loading.value = true;
  dashboardError.value = '';
  try {
    summary.value = await api<DashboardSummary>('/dashboard');
  } catch (caught) {
    dashboardError.value =
      caught instanceof Error ? caught.message : 'Nie udało się odświeżyć dashboardu.';
  } finally {
    loading.value = false;
  }
}

useRealtimeRefresh(
  ['iot.status', 'iot.telemetry', 'iot.alert', 'iot.diagnostic', 'iot.job.result'],
  loadDashboard
);

onMounted(loadDashboard);
</script>

<style src="../dashboard.css"></style>
<style src="../sage-dashboard.css"></style>
