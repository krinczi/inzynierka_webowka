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
          <span class="muted">Tryb interakcji</span>
          <strong>{{ device.debugMode.enabled ? 'aktywny' : 'normalny' }}</strong>
          <small v-if="device.debugMode.expiresAt" class="muted">
            do {{ new Date(device.debugMode.expiresAt).toLocaleString() }}
          </small>
        </article>
        <article class="metric-card">
          <span class="muted">Alarmy</span>
          <strong>{{ device.alarmsCount }}</strong>
        </article>
      </div>
    </div>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h2>Aktualizacja OTA</h2>
          <p class="muted">Podpisany firmware, trial boot i automatyczny rollback.</p>
        </div>
        <RouterLink class="primary-button" to="/firmware">
          <i class="pi pi-upload" />
          Wybierz wydanie
        </RouterLink>
      </div>
      <div v-if="device.currentJob" class="job-row">
        <div class="job-row-header">
          <div>
            <strong>{{ device.currentJob.type }}</strong>
            <p class="muted">
              Firmware v{{ device.currentJob.firmwareVersion ?? '—' }} ·
              {{ device.currentJob.otaPhase ?? 'oczekiwanie' }}
            </p>
          </div>
          <StatusBadge :label="device.currentJob.status" />
        </div>
        <div class="job-progress">
          <span :style="{ width: `${device.currentJob.progressPercent}%` }" />
        </div>
      </div>
      <p v-else class="empty-state">Urządzenie nie ma aktywnej aktualizacji.</p>

      <table v-if="device.recentJobs?.length" class="data-table">
        <thead>
          <tr>
            <th>Wersja</th>
            <th>Status</th>
            <th>Faza</th>
            <th>Utworzono</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="job in device.recentJobs" :key="job.id">
            <td>{{ job.firmwareVersion ?? '—' }}</td>
            <td><StatusBadge :label="job.status" /></td>
            <td>{{ job.otaPhase ?? '—' }}</td>
            <td>{{ new Date(job.createdAt).toLocaleString() }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h2>Komenda testowa STM32</h2>
          <p class="muted">Publikacja na topic MQTT urządzenia: <strong>cmd</strong>.</p>
        </div>
        <div class="toolbar">
          <button
            class="secondary-button"
            type="button"
            :disabled="commandSending"
            @click="sendLedCommand(false)"
          >
            <i class="pi pi-power-off" />
            LED off
          </button>
          <button
            class="primary-button"
            type="button"
            :disabled="commandSending"
            @click="sendLedCommand(true)"
          >
            <i class="pi pi-bolt" />
            LED on
          </button>
        </div>
      </div>
      <p v-if="commandResult" class="metric-chip">
        {{ commandResult }}
      </p>
      <p v-if="commandError" class="error-box">{{ commandError }}</p>

      <div class="form-grid">
        <label>
          Czas pełnej interakcji (30–1800 s)
          <input
            v-model.number="interactionDurationSeconds"
            type="number"
            min="30"
            max="1800"
            step="1"
            :disabled="commandSending"
          />
        </label>
      </div>
      <div class="toolbar">
        <button
          class="primary-button"
          type="button"
          :disabled="commandSending"
          @click="startInteractionMode"
        >
          <i class="pi pi-play" />
          Uruchom tryb interakcji
        </button>
        <button
          class="secondary-button"
          type="button"
          :disabled="commandSending"
          @click="stopInteractionMode"
        >
          <i class="pi pi-stop" />
          Zakończ
        </button>
        <button
          class="secondary-button"
          type="button"
          :disabled="commandSending"
          @click="refreshInteractionStatus"
        >
          <i class="pi pi-refresh" />
          Pobierz stan
        </button>
      </div>
      <p class="muted">
        W tym trybie STM32 wysyła telemetrię maksymalnie co 5 s i diagnostykę co 10 s. Po upływie
        czasu automatycznie wraca do trybu normalnego.
      </p>

      <table v-if="device.recentCommands?.length" class="data-table">
        <thead>
          <tr>
            <th>Command ID</th>
            <th>Typ</th>
            <th>Status</th>
            <th>Wynik</th>
            <th>Czas wykonania</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="command in device.recentCommands" :key="command.id">
            <td>{{ command.commandId }}</td>
            <td>{{ command.type }}</td>
            <td><StatusBadge :label="command.status" /></td>
            <td>{{ command.resultMessage ?? 'Oczekiwanie na STM32' }}</td>
            <td>{{ command.executedAt ? new Date(command.executedAt).toLocaleString() : '—' }}</td>
          </tr>
        </tbody>
      </table>
    </section>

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
import { useRealtimeRefresh } from '../services/realtime';

const route = useRoute();
const device = ref<Record<string, any> | null>(null);
const commandSending = ref(false);
const commandResult = ref('');
const commandError = ref('');
const interactionDurationSeconds = ref(300);

async function loadDevice() {
  device.value = await api<Record<string, any>>(`/devices/${route.params.id}`);
}

onMounted(loadDevice);
useRealtimeRefresh(
  [
    'iot.status',
    'iot.telemetry',
    'iot.alert',
    'iot.diagnostic',
    'iot.command.result',
    'iot.config.reported'
  ],
  loadDevice
);

async function sendLedCommand(value: boolean) {
  await sendDeviceCommand('set_led', value);
}

async function startInteractionMode() {
  await sendDeviceCommand('interaction.start', {
    durationSeconds: interactionDurationSeconds.value
  });
}

async function stopInteractionMode() {
  await sendDeviceCommand('interaction.stop', true);
}

async function refreshInteractionStatus() {
  await sendDeviceCommand('interaction.status', true);
}

async function sendDeviceCommand(type: string, value: unknown) {
  commandSending.value = true;
  commandResult.value = '';
  commandError.value = '';

  try {
    const result = await api<Record<string, any>>(`/devices/${route.params.id}/commands`, {
      method: 'POST',
      body: JSON.stringify({
        type,
        value
      })
    });
    commandResult.value = result.sentToAws
      ? `Wysłano ${result.commandId} na ${result.topic}.`
      : `Zapisano ${result.commandId}, ale AWS_IOT_ENDPOINT nie jest ustawiony.`;
  } catch (error) {
    commandError.value = error instanceof Error ? error.message : 'Nie udało się wysłać komendy.';
  } finally {
    commandSending.value = false;
  }
}
</script>
