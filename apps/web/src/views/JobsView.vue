<template>
  <section class="grid">
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2>Nowy job</h2>
          <p class="muted">
            Aktualizacja firmware używa AWS IoT Jobs, nie zwykłego topicu aplikacyjnego.
          </p>
        </div>
        <button class="primary-button" type="button" :disabled="!canCreateJob" @click="createJob">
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
        <label v-if="form.type === 'FIRMWARE_UPDATE'" class="field">
          Podpisane wydanie
          <select v-model="form.firmwareId">
            <option value="" disabled>Wybierz firmware</option>
            <option v-for="entry in deployableFirmware" :key="entry.id" :value="entry.id">
              v{{ entry.imageVersion }} · {{ entry.fileName }}
            </option>
          </select>
        </label>
        <label v-else class="field">
          Parametr operacji
          <input v-model="form.s3Key" placeholder="Opcjonalny parametr operacji" />
        </label>
      </div>
      <p v-if="message" class="metric-chip">{{ message }}</p>
      <p v-if="errorMessage" class="error-box">{{ errorMessage }}</p>
    </div>

    <section class="panel">
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Typ</th>
              <th>Urządzenie</th>
              <th>Status</th>
              <th>Faza OTA</th>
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
              <td>{{ job.otaPhase ?? '—' }}</td>
              <td>
                <div class="job-progress" :title="`${job.progressPercent}%`">
                  <span :style="{ width: `${job.progressPercent}%` }" />
                </div>
                <small>{{ job.progressPercent }}%</small>
              </td>
              <td><StatusBadge :label="job.integrityStatus" /></td>
              <td>{{ job.retryCount }}</td>
              <td>
                <button
                  class="secondary-button"
                  type="button"
                  :disabled="refreshingJobId === job.id"
                  @click="job.awsJobId ? refresh(job.id) : retry(job.id)"
                >
                  <i
                    :class="
                      refreshingJobId === job.id
                        ? 'pi pi-spin pi-spinner'
                        : job.awsJobId
                          ? 'pi pi-cloud-download'
                          : 'pi pi-replay'
                    "
                  />
                  {{ job.awsJobId ? 'Odśwież AWS' : 'Retry' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import StatusBadge from '../components/StatusBadge.vue';
import { api } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';

const devices = ref<Array<{ id: string; name: string }>>([]);
const jobs = ref<Array<Record<string, any>>>([]);
const firmware = ref<Array<Record<string, any>>>([]);
const refreshingJobId = ref('');
const message = ref('');
const errorMessage = ref('');
const form = reactive({
  deviceId: '',
  type: 'FIRMWARE_UPDATE',
  firmwareId: '',
  s3Key: ''
});
const deployableFirmware = computed(() => firmware.value.filter((entry) => entry.deployable));
const canCreateJob = computed(
  () => Boolean(form.deviceId) && (form.type !== 'FIRMWARE_UPDATE' || Boolean(form.firmwareId))
);

async function load() {
  const [deviceList, jobList, firmwareList] = await Promise.all([
    api<Array<{ id: string; name: string }>>('/devices'),
    api<Array<Record<string, any>>>('/jobs'),
    api<Array<Record<string, any>>>('/firmware')
  ]);
  devices.value = deviceList;
  jobs.value = jobList;
  firmware.value = firmwareList;
  form.deviceId ||= deviceList[0]?.id ?? '';
  form.firmwareId ||= deployableFirmware.value[0]?.id ?? '';
}

async function createJob() {
  message.value = '';
  errorMessage.value = '';
  try {
    await api('/jobs', {
      method: 'POST',
      body: JSON.stringify(form)
    });
    message.value = 'Job został utworzony.';
    await load();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : 'Nie udało się utworzyć joba.';
  }
}

async function retry(id: string) {
  message.value = '';
  errorMessage.value = '';
  try {
    await api(`/jobs/${id}/retry`, { method: 'POST' });
    await load();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : 'Nie udało się ponowić joba.';
  }
}

async function refresh(id: string) {
  refreshingJobId.value = id;
  message.value = '';
  errorMessage.value = '';
  try {
    await api(`/jobs/${id}/refresh`, { method: 'POST' });
    message.value = 'Status pobrano bezpośrednio z AWS IoT Jobs.';
    await load();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : 'Nie udało się odświeżyć joba.';
  } finally {
    refreshingJobId.value = '';
  }
}

function deviceName(id: string) {
  return devices.value.find((device) => device.id === id)?.name ?? id;
}

onMounted(load);
useRealtimeRefresh(['iot.job.result', 'iot.status'], load);
</script>

<style scoped>
.table-scroll {
  overflow-x: auto;
}

.job-progress {
  min-width: 90px;
}
</style>
