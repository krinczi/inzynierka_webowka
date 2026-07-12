<template>
  <section class="grid">
    <div class="panel">
      <div class="panel-header">
        <h2>Nowy job</h2>
        <button class="primary-button" type="button" @click="createJob">
          <i class="pi pi-send" />
          Uruchom
        </button>
      </div>
      <div class="form-row">
        <label class="field">
          Urządzenie
          <select v-model="form.deviceId">
            <option v-for="device in devices" :key="device.id" :value="device.id">
              {{ device.name }}
            </option>
          </select>
        </label>
        <label class="field">
          Typ
          <select v-model="form.type">
            <option>FIRMWARE_UPDATE</option>
            <option>SERVICE_OPERATION</option>
            <option>CONFIG_SYNC</option>
            <option>REBOOT</option>
          </select>
        </label>
        <label class="field">
          S3 key
          <input v-model="form.s3Key" />
        </label>
        <label class="field">
          Firmware
          <input v-model="form.firmwareVersion" />
        </label>
        <label class="field">
          Checksum
          <input v-model="form.checksum" />
        </label>
      </div>
    </div>

    <section class="panel">
      <table class="data-table">
        <thead>
          <tr>
            <th>Typ</th>
            <th>Urządzenie</th>
            <th>Status</th>
            <th>Postęp</th>
            <th>Integralność</th>
            <th>Retry</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="job in jobs" :key="job.id">
            <td>{{ job.type }}</td>
            <td>{{ deviceName(job.deviceId) }}</td>
            <td><StatusBadge :label="job.status" /></td>
            <td>{{ job.progressPercent }}%</td>
            <td><StatusBadge :label="job.integrityStatus" /></td>
            <td>{{ job.retryCount }}</td>
            <td>
              <button class="secondary-button" type="button" @click="retry(job.id)">
                <i class="pi pi-replay" />
                Retry
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  </section>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import StatusBadge from '../components/StatusBadge.vue';
import { api } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';

const devices = ref<Array<{ id: string; name: string }>>([]);
const jobs = ref<Array<Record<string, any>>>([]);
const form = reactive({
  deviceId: '',
  type: 'FIRMWARE_UPDATE',
  s3Key: 'firmware/stm32h753/1.4.4.bin',
  firmwareVersion: '1.4.4',
  checksum: 'sha256:demo'
});

async function load() {
  devices.value = await api<Array<{ id: string; name: string }>>('/devices');
  form.deviceId ||= devices.value[0]?.id ?? '';
  jobs.value = await api<Array<Record<string, any>>>('/jobs');
}

async function createJob() {
  await api('/jobs', {
    method: 'POST',
    body: JSON.stringify(form)
  });
  await load();
}

async function retry(id: string) {
  await api(`/jobs/${id}/retry`, { method: 'POST' });
  await load();
}

function deviceName(id: string) {
  return devices.value.find((device) => device.id === id)?.name ?? id;
}

onMounted(load);
useRealtimeRefresh(['iot.job.result', 'iot.status'], load);
</script>
