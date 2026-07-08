<template>
  <section class="grid">
    <div class="summary-grid">
      <article class="metric-card">
        <span class="muted">Wszystkie urządzenia</span>
        <strong>{{ summary?.devicesTotal ?? 0 }}</strong>
      </article>
      <article class="metric-card">
        <span class="muted">Aktywne</span>
        <strong>{{ summary?.devicesActive ?? 0 }}</strong>
      </article>
      <article class="metric-card">
        <span class="muted">Offline</span>
        <strong>{{ summary?.devicesOffline ?? 0 }}</strong>
      </article>
      <article class="metric-card">
        <span class="muted">Krytyczne</span>
        <strong>{{ summary?.criticalEvents ?? 0 }}</strong>
      </article>
      <article class="metric-card">
        <span class="muted">Aktywne joby</span>
        <strong>{{ summary?.activeJobs ?? 0 }}</strong>
      </article>
    </div>

    <div class="two-column">
      <section class="panel">
        <div class="panel-header">
          <h2>Ostatnie alarmy i zdarzenia</h2>
          <RouterLink class="secondary-button" to="/events">
            <i class="pi pi-bell" />
            Otwórz
          </RouterLink>
        </div>
        <table class="data-table">
          <thead>
            <tr>
              <th>Poziom</th>
              <th>Kod</th>
              <th>Komunikat</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="event in summary?.recentEvents ?? []" :key="event.id">
              <td><StatusBadge :label="event.severity" /></td>
              <td>{{ event.code }}</td>
              <td>{{ event.message }}</td>
              <td><StatusBadge :label="event.status" /></td>
            </tr>
          </tbody>
        </table>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h2>Telemetria</h2>
          <RouterLink class="secondary-button" to="/telemetry">
            <i class="pi pi-chart-line" />
            Wykresy
          </RouterLink>
        </div>
        <div class="grid">
          <span v-for="entry in summary?.latestTelemetry ?? []" :key="entry.id" class="metric-chip">
            {{ entry.metric }}: {{ entry.value }} {{ entry.unit }}
          </span>
        </div>
      </section>
    </div>

    <section class="panel">
      <div class="panel-header">
        <h2>Status aktywnych jobów</h2>
        <RouterLink class="secondary-button" to="/jobs">
          <i class="pi pi-briefcase" />
          Joby
        </RouterLink>
      </div>
      <table class="data-table">
        <thead>
          <tr>
            <th>Typ</th>
            <th>Status</th>
            <th>Postęp</th>
            <th>Firmware</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="job in summary?.jobs ?? []" :key="job.id">
            <td>{{ job.type }}</td>
            <td><StatusBadge :label="job.status" /></td>
            <td>{{ job.progressPercent }}%</td>
            <td>{{ job.firmwareVersion ?? '—' }}</td>
          </tr>
        </tbody>
      </table>
    </section>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import StatusBadge from '../components/StatusBadge.vue';
import { api } from '../services/api';

interface DashboardSummary {
  devicesTotal: number;
  devicesActive: number;
  devicesOffline: number;
  criticalEvents: number;
  activeJobs: number;
  latestTelemetry: Array<Record<string, any>>;
  recentEvents: Array<Record<string, any>>;
  jobs: Array<Record<string, any>>;
}

const summary = ref<DashboardSummary | null>(null);

onMounted(async () => {
  summary.value = await api<DashboardSummary>('/dashboard');
});
</script>
