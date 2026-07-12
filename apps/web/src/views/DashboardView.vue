<template>
  <section class="dashboard-page">
    <section class="dashboard-hero">
      <div>
        <p class="eyebrow">Centrum operacyjne</p>
        <h2>Stan floty urządzeń IoT</h2>
        <p>Najważniejsze statusy, alarmy, telemetria i joby serwisowe w jednym miejscu.</p>
      </div>
      <div class="dashboard-hero-actions">
        <RouterLink class="primary-button" to="/devices">
          <i class="pi pi-microchip" />
          Urządzenia
        </RouterLink>
      </div>
    </section>

    <section class="dashboard-kpi-grid" aria-label="Podsumowanie dashboardu">
      <RouterLink
        v-for="card in kpiCards"
        :key="card.label"
        class="dashboard-kpi"
        :class="card.tone"
        :to="card.to"
      >
        <span class="dashboard-kpi-icon">
          <i :class="card.icon" />
        </span>
        <span class="muted">{{ card.label }}</span>
        <strong>{{ card.value }}</strong>
        <small>{{ card.hint }}</small>
      </RouterLink>
    </section>

    <section class="dashboard-layout">
      <section class="panel dashboard-health">
        <div class="panel-header">
          <div>
            <h2>Kondycja floty</h2>
            <p class="muted">{{ fleetStatusText }}</p>
          </div>
          <StatusBadge :label="fleetStatusBadge" />
        </div>

        <div class="fleet-meter" aria-hidden="true">
          <span class="fleet-meter-online" :style="{ width: `${onlinePercent}%` }" />
          <span class="fleet-meter-offline" :style="{ width: `${offlinePercent}%` }" />
        </div>

        <div class="fleet-breakdown">
          <div>
            <span class="muted">Online</span>
            <strong>{{ onlineDevices }}</strong>
          </div>
          <div>
            <span class="muted">Offline</span>
            <strong>{{ summary?.devicesOffline ?? 0 }}</strong>
          </div>
          <div>
            <span class="muted">Aktywne</span>
            <strong>{{ summary?.devicesActive ?? 0 }}</strong>
          </div>
        </div>

        <div class="quick-actions">
          <RouterLink to="/telemetry">
            <i class="pi pi-chart-line" />
            Telemetria
          </RouterLink>
          <RouterLink to="/events">
            <i class="pi pi-bell" />
            Alarmy
          </RouterLink>
          <RouterLink to="/configuration">
            <i class="pi pi-sliders-h" />
            Konfiguracja
          </RouterLink>
          <RouterLink to="/provisioning">
            <i class="pi pi-key" />
            Provisioning
          </RouterLink>
        </div>
      </section>

      <section class="panel telemetry-snapshot">
        <div class="panel-header">
          <div>
            <h2>Ostatnie odczyty</h2>
            <p class="muted">Najnowsze dane z urządzeń.</p>
          </div>
          <RouterLink class="icon-button" to="/telemetry" title="Otwórz telemetrię">
            <i class="pi pi-arrow-up-right" />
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
              <i :class="metricIcon(entry.metric)" />
            </span>
            <div>
              <strong>{{ readableMetric(entry.metric) }}</strong>
              <span class="muted">{{ formatTime(entry.recordedAt) }}</span>
            </div>
            <strong class="telemetry-value">{{ entry.value }} {{ entry.unit }}</strong>
          </RouterLink>
        </div>
        <p v-else class="empty-state">Brak danych telemetrycznych.</p>
      </section>
    </section>

    <section class="dashboard-layout dashboard-layout-secondary">
      <section class="panel">
        <div class="panel-header">
          <div>
            <h2>Priorytetowe zdarzenia</h2>
            <p class="muted">Alarmy i zdarzenia wymagające uwagi.</p>
          </div>
          <RouterLink class="secondary-button" to="/events">
            <i class="pi pi-bell" />
            Wszystkie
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
            <h2>Aktywne joby</h2>
            <p class="muted">Postęp operacji serwisowych.</p>
          </div>
          <RouterLink class="secondary-button" to="/jobs">
            <i class="pi pi-briefcase" />
            Joby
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
            <div class="job-progress" aria-hidden="true">
              <span :style="{ width: `${job.progressPercent}%` }" />
            </div>
            <div class="job-row-footer">
              <span>{{ job.progressPercent }}% wykonania</span>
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

const fleetStatusBadge = computed(() => {
  if ((summary.value?.criticalEvents ?? 0) > 0) {
    return 'CRITICAL';
  }
  if ((summary.value?.devicesOffline ?? 0) > 0) {
    return 'WARNING';
  }
  return 'ONLINE';
});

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
  summary.value = await api<DashboardSummary>('/dashboard');
}

useRealtimeRefresh(
  ['iot.status', 'iot.telemetry', 'iot.alert', 'iot.diagnostic', 'iot.job.result'],
  loadDashboard
);

onMounted(loadDashboard);
</script>
