<template>
  <section class="grid">
    <div class="two-column">
      <section class="panel">
        <div class="panel-header">
          <h2>Tryb interakcji</h2>
          <button
            class="primary-button"
            type="button"
            :disabled="interactionSending"
            @click="setDebug"
          >
            <i class="pi pi-bolt" />
            Zapisz
          </button>
        </div>
        <div class="form-grid">
          <label>
            Urządzenie
            <select v-model="selectedDeviceId">
              <option v-for="device in devices" :key="device.id" :value="device.id">
                {{ device.name }}
              </option>
            </select>
          </label>
          <label>
            Stan
            <select v-model="debug.enabled">
              <option :value="true">Włączony</option>
              <option :value="false">Wyłączony</option>
            </select>
          </label>
          <label>
            Czas działania (1–30 min)
            <input v-model.number="debug.ttlMinutes" type="number" min="1" max="30" />
          </label>
          <p v-if="debugStatus" class="muted">
            Aktualnie: {{ debugStatus.enabled ? 'włączony' : 'wyłączony' }}, do
            {{ debugStatus.expiresAt ? new Date(debugStatus.expiresAt).toLocaleString() : '—' }}
          </p>
          <p v-if="interactionResult" class="metric-chip">{{ interactionResult }}</p>
          <p v-if="interactionError" class="error-box">{{ interactionError }}</p>
          <p class="muted">
            Stan zmienia się dopiero po potwierdzeniu przez STM32 na topicu status.
          </p>
        </div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h2>Filtry logów</h2>
          <button class="secondary-button" type="button" @click="loadLogs">
            <i class="pi pi-refresh" />
            Odśwież
          </button>
        </div>
        <div class="form-grid">
          <label>
            Poziom
            <select v-model="filters.level">
              <option value="">Wszystkie</option>
              <option>ERROR</option>
              <option>WARN</option>
              <option>INFO</option>
              <option>DEBUG</option>
              <option>TRACE</option>
            </select>
          </label>
          <label>
            Limit
            <input v-model.number="filters.limit" type="number" min="1" max="1000" />
          </label>
        </div>
      </section>
    </div>

    <section class="panel">
      <table class="data-table">
        <thead>
          <tr>
            <th>Poziom</th>
            <th>Urządzenie</th>
            <th>Komunikat</th>
            <th>Czas</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="log in logs" :key="log.id">
            <td><StatusBadge :label="log.level" /></td>
            <td>{{ deviceName(log.deviceId) }}</td>
            <td>{{ log.message }}</td>
            <td>{{ new Date(log.createdAt).toLocaleString() }}</td>
          </tr>
        </tbody>
      </table>
    </section>
  </section>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue';
import StatusBadge from '../components/StatusBadge.vue';
import { api } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';

const devices = ref<Array<{ id: string; name: string }>>([]);
const logs = ref<Array<Record<string, any>>>([]);
const selectedDeviceId = ref('');
const debugStatus = ref<Record<string, any> | null>(null);
const interactionSending = ref(false);
const interactionResult = ref('');
const interactionError = ref('');
const debug = reactive({
  enabled: true,
  ttlMinutes: 5
});
const filters = reactive({
  level: '',
  limit: 200
});

async function loadLogs() {
  const params = new URLSearchParams();
  if (selectedDeviceId.value) params.set('deviceId', selectedDeviceId.value);
  if (filters.level) params.set('level', filters.level);
  params.set('limit', String(filters.limit));
  logs.value = await api<Array<Record<string, any>>>(`/diagnostics/logs?${params.toString()}`);
}

async function loadDebug() {
  if (!selectedDeviceId.value) return;
  debugStatus.value = await api<Record<string, any>>(
    `/diagnostics/devices/${selectedDeviceId.value}/debug`
  );
}

async function setDebug() {
  if (!selectedDeviceId.value) return;
  interactionSending.value = true;
  interactionResult.value = '';
  interactionError.value = '';
  try {
    const result = await api<Record<string, any>>(
      `/diagnostics/devices/${selectedDeviceId.value}/debug`,
      {
        method: 'PATCH',
        body: JSON.stringify(debug)
      }
    );
    interactionResult.value = result.sentToAws
      ? `Wysłano ${result.commandId}; oczekiwanie na potwierdzenie STM32.`
      : `Zapisano ${result.commandId}, ale połączenie z AWS IoT jest niedostępne.`;
    await loadLogs();
  } catch (error) {
    interactionError.value =
      error instanceof Error ? error.message : 'Nie udało się zmienić trybu interakcji.';
  } finally {
    interactionSending.value = false;
  }
}

function deviceName(id: string) {
  return devices.value.find((device) => device.id === id)?.name ?? id;
}

watch(selectedDeviceId, async () => {
  await loadDebug();
  await loadLogs();
});

onMounted(async () => {
  devices.value = await api<Array<{ id: string; name: string }>>('/devices');
  selectedDeviceId.value = devices.value[0]?.id ?? '';
  await loadDebug();
  await loadLogs();
});

useRealtimeRefresh(['iot.diagnostic'], loadLogs);
useRealtimeRefresh(['iot.status'], async () => {
  await Promise.all([loadDebug(), loadLogs()]);
});
</script>
