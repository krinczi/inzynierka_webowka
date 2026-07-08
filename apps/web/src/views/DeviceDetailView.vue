<template>
  <section v-if="device" class="grid">
    <div class="device-card">
      <header>
        <div>
          <h2>{{ device.name }}</h2>
          <p class="muted">{{ device.serialNumber }} · {{ device.deviceId }}</p>
        </div>
        <div class="toolbar">
          <StatusBadge :label="device.status" />
          <StatusBadge :label="device.connectionStatus" />
        </div>
      </header>

      <div class="summary-grid">
        <article class="metric-card">
          <span class="muted">Firmware</span>
          <strong>{{ device.firmwareVersion }}</strong>
        </article>
        <article class="metric-card">
          <span class="muted">Konfiguracja</span>
          <strong>v{{ device.configurationVersion }}</strong>
        </article>
        <article class="metric-card">
          <span class="muted">AWS IoT</span>
          <strong>{{ device.awsIotConnected ? 'online' : 'offline' }}</strong>
        </article>
        <article class="metric-card">
          <span class="muted">Debug</span>
          <strong>{{ device.debugMode.enabled ? 'on' : 'off' }}</strong>
        </article>
        <article class="metric-card">
          <span class="muted">Alarmy</span>
          <strong>{{ device.alarmsCount }}</strong>
        </article>
      </div>
    </div>

    <div class="two-column">
      <section class="panel">
        <div class="panel-header">
          <h2>Najnowsza telemetria</h2>
          <RouterLink class="secondary-button" to="/telemetry">
            <i class="pi pi-chart-line" />
            Historia
          </RouterLink>
        </div>
        <table class="data-table">
          <thead>
            <tr>
              <th>Parametr</th>
              <th>Wartość</th>
              <th>Czas</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in device.latestTelemetry" :key="entry.id">
              <td>{{ entry.metric }}</td>
              <td>{{ entry.value }} {{ entry.unit }}</td>
              <td>{{ new Date(entry.recordedAt).toLocaleString() }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h2>Ostatnie zdarzenia</h2>
          <RouterLink class="secondary-button" to="/events">
            <i class="pi pi-bell" />
            Alarmy
          </RouterLink>
        </div>
        <table class="data-table">
          <tbody>
            <tr v-for="event in device.recentEvents" :key="event.id">
              <td><StatusBadge :label="event.severity" /></td>
              <td>{{ event.code }}</td>
              <td>{{ event.message }}</td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>

    <section class="panel">
      <div class="panel-header">
        <h2>Przypisania użytkowników</h2>
      </div>
      <table class="data-table">
        <thead>
          <tr>
            <th>User ID</th>
            <th>Rola</th>
            <th>Od</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="assignment in device.assignments" :key="assignment.userId">
            <td>{{ assignment.userId }}</td>
            <td><StatusBadge :label="assignment.role" /></td>
            <td>{{ new Date(assignment.createdAt).toLocaleString() }}</td>
          </tr>
        </tbody>
      </table>
    </section>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import StatusBadge from '../components/StatusBadge.vue';
import { api } from '../services/api';

const route = useRoute();
const device = ref<Record<string, any> | null>(null);

onMounted(async () => {
  device.value = await api<Record<string, any>>(`/devices/${route.params.id}`);
});
</script>
