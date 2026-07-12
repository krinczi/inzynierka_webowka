<template>
  <section class="grid">
    <div class="panel">
      <div class="panel-header">
        <h2>Konfiguracja urządzenia</h2>
        <button class="primary-button" type="button" @click="save">
          <i class="pi pi-save" />
          Zapisz
        </button>
      </div>
      <div class="form-row">
        <label class="field">
          Urządzenie
          <select v-model="selectedDeviceId">
            <option v-for="device in devices" :key="device.id" :value="device.id">
              {{ device.name }}
            </option>
          </select>
        </label>
        <span v-if="configuration" class="metric-chip">v{{ configuration.version }}</span>
        <span v-if="configuration?.shadowSync" class="metric-chip">Device Shadow</span>
      </div>
    </div>

    <div class="two-column">
      <section class="panel">
        <div class="panel-header">
          <h2>Żądana konfiguracja</h2>
        </div>
        <div class="form-grid">
          <label>
            Częstotliwość telemetrii
            <input
              v-model.number="form.telemetry.frequencySeconds"
              type="number"
              min="5"
              max="3600"
            />
          </label>
          <label>
            Parametry telemetryczne
            <input v-model="metricsText" />
          </label>
          <label>
            Poziom logowania
            <select v-model="form.diagnostics.logLevel">
              <option>ERROR</option>
              <option>WARN</option>
              <option>INFO</option>
              <option>DEBUG</option>
              <option>TRACE</option>
            </select>
          </label>
          <label>
            Maksymalny rozmiar logu
            <input
              v-model.number="form.diagnostics.maxMessageBytes"
              type="number"
              min="64"
              max="4096"
            />
          </label>
          <label>
            MQTT keep alive
            <input
              v-model.number="form.network.mqttKeepAliveSeconds"
              type="number"
              min="15"
              max="900"
            />
          </label>
          <label class="toolbar">
            <input v-model="form.firmware.allowRollback" type="checkbox" />
            Rollback firmware
          </label>
        </div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h2>Stan reported</h2>
        </div>
        <pre class="json-preview">{{ configuration?.reported }}</pre>
      </section>
    </div>

    <section class="panel">
      <div class="panel-header">
        <h2>Historia zmian</h2>
      </div>
      <table class="data-table">
        <thead>
          <tr>
            <th>Wersja</th>
            <th>Użytkownik</th>
            <th>Czas</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="entry in history" :key="entry.id">
            <td>v{{ entry.version }}</td>
            <td>{{ entry.changedByUserId }}</td>
            <td>{{ new Date(entry.createdAt).toLocaleString() }}</td>
          </tr>
        </tbody>
      </table>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { api } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';

const devices = ref<Array<{ id: string; name: string }>>([]);
const selectedDeviceId = ref('');
const configuration = ref<Record<string, any> | null>(null);
const history = ref<Array<Record<string, any>>>([]);
const form = reactive({
  telemetry: { frequencySeconds: 30, enabledMetrics: ['temperature', 'voltage'] as string[] },
  diagnostics: { logLevel: 'INFO', maxMessageBytes: 512 },
  network: { mqttKeepAliveSeconds: 60 },
  firmware: { allowRollback: false }
});

const metricsText = computed({
  get: () => form.telemetry.enabledMetrics.join(', '),
  set: (value: string) => {
    form.telemetry.enabledMetrics = value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
});

async function load() {
  if (!selectedDeviceId.value) return;
  configuration.value = await api<Record<string, any>>(
    `/configuration/devices/${selectedDeviceId.value}`
  );
  history.value = await api<Array<Record<string, any>>>(
    `/configuration/devices/${selectedDeviceId.value}/history`
  );
  Object.assign(form.telemetry, configuration.value.desired.telemetry);
  Object.assign(form.diagnostics, configuration.value.desired.diagnostics);
  Object.assign(form.network, configuration.value.desired.network);
  Object.assign(form.firmware, configuration.value.desired.firmware);
}

async function save() {
  if (!selectedDeviceId.value) return;
  configuration.value = await api<Record<string, any>>(
    `/configuration/devices/${selectedDeviceId.value}`,
    {
      method: 'PUT',
      body: JSON.stringify(form)
    }
  );
  await load();
}

watch(selectedDeviceId, load);

onMounted(async () => {
  devices.value = await api<Array<{ id: string; name: string }>>('/devices');
  selectedDeviceId.value = devices.value[0]?.id ?? '';
  await load();
});

useRealtimeRefresh(['iot.config.reported', 'iot.status'], load);
</script>
