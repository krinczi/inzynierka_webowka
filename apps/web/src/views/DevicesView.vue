<template>
  <section class="grid">
    <div class="panel">
      <div class="panel-header">
        <h2>Dodaj urządzenie</h2>
      </div>
      <form class="form-row" @submit.prevent="createDevice">
        <label class="field">
          Device ID
          <input v-model="form.deviceId" required />
        </label>
        <label class="field">
          Numer seryjny
          <input v-model="form.serialNumber" required />
        </label>
        <label class="field">
          Nazwa
          <input v-model="form.name" required />
        </label>
        <label class="field">
          AWS Thing
          <input v-model="form.awsThingName" />
        </label>
        <button class="primary-button" type="submit">
          <i class="pi pi-plus" />
          Dodaj
        </button>
      </form>
    </div>

    <div class="device-grid">
      <article v-for="device in devices" :key="device.id" class="device-card">
        <header>
          <div>
            <h2>{{ device.name }}</h2>
            <p class="muted">{{ device.deviceId }}</p>
          </div>
          <StatusBadge :label="device.connectionStatus" />
        </header>
        <div class="toolbar">
          <StatusBadge :label="device.status" />
          <StatusBadge :label="device.provisioningStatus" />
        </div>
        <p>
          Firmware <strong>{{ device.firmwareVersion }}</strong
          >, konfiguracja v{{ device.configurationVersion }}
        </p>
        <p class="muted">Ostatni kontakt: {{ formatDate(device.lastSeenAt) }}</p>
        <RouterLink class="secondary-button" :to="`/devices/${device.id}`">
          <i class="pi pi-eye" />
          Szczegóły
        </RouterLink>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import StatusBadge from '../components/StatusBadge.vue';
import { api } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';

interface Device {
  id: string;
  deviceId: string;
  serialNumber: string;
  name: string;
  status: string;
  connectionStatus: string;
  provisioningStatus: string;
  lastSeenAt: string | null;
  firmwareVersion: string;
  configurationVersion: number;
}

const devices = ref<Device[]>([]);
const form = reactive({
  deviceId: '',
  serialNumber: '',
  name: '',
  awsThingName: ''
});

async function load() {
  devices.value = await api<Device[]>('/devices');
}

async function createDevice() {
  await api<Device>('/devices', {
    method: 'POST',
    body: JSON.stringify({
      deviceId: form.deviceId,
      serialNumber: form.serialNumber,
      name: form.name,
      awsThingName: form.awsThingName || undefined
    })
  });
  Object.assign(form, { deviceId: '', serialNumber: '', name: '', awsThingName: '' });
  await load();
}

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleString() : 'brak';
}

onMounted(load);
useRealtimeRefresh(['iot.status', 'iot.telemetry', 'iot.alert'], load);
</script>
