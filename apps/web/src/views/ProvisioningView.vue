<template>
  <section class="grid">
    <section class="panel">
      <div class="panel-header">
        <h2>Automatyczny provisioning AWS Fleet</h2>
        <span class="metric-chip">Tryb podstawowy</span>
      </div>
      <p class="muted">
        Przy pierwszym uruchomieniu STM32 sam pobiera z AWS unikalny certyfikat, rejestruje Thing i
        zapisuje poświadczenia w pamięci Flash. Aplikacja zaczyna zarządzać urządzeniem po
        zakończeniu tego procesu — nie przesyła ani nie przechowuje klucza prywatnego.
      </p>
    </section>

    <div class="two-column">
      <section class="panel">
        <div class="panel-header">
          <h2>Tryb serwisowy: token aktywacyjny</h2>
          <button
            class="primary-button"
            type="button"
            :disabled="requestPending"
            @click="createToken"
          >
            <i class="pi pi-key" />
            Wygeneruj
          </button>
        </div>
        <div class="form-grid">
          <label>
            Urządzenie
            <select v-model="tokenForm.deviceId">
              <option v-for="device in devices" :key="device.id" :value="device.id">
                {{ device.name }}
              </option>
            </select>
          </label>
          <label>
            Ważność
            <input v-model.number="tokenForm.expiresInMinutes" type="number" min="5" max="60" />
          </label>
          <p v-if="createdToken" class="metric-chip">
            {{ createdToken.token }}
          </p>
          <p v-if="createdToken" class="muted">
            Token jest widoczny tylko teraz. Po odświeżeniu pozostanie wyłącznie jego skrócona
            końcówka.
          </p>
        </div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h2>Serwisowa aktywacja urządzenia</h2>
          <button
            class="secondary-button"
            type="button"
            :disabled="requestPending"
            @click="activate"
          >
            <i class="pi pi-check-circle" />
            Aktywuj
          </button>
        </div>
        <div class="form-grid">
          <label>
            Token
            <input v-model="activation.token" />
          </label>
          <label>
            Numer seryjny
            <input v-model="activation.serialNumber" />
          </label>
          <label>
            UID sprzętowy STM32 (24 znaki hex)
            <input v-model.trim="activation.hardwareUid" maxlength="24" />
          </label>
          <p v-if="selectedDevice" class="muted">
            Oczekiwane urządzenie: {{ selectedDevice.serialNumber }} · UID:
            {{ selectedDevice.hardwareUid ?? 'oczekiwanie na status STM32' }}
          </p>
          <p v-if="activationResult" class="metric-chip">
            {{ activationResult.provisioningStatus }} · {{ activationResult.commandId }}
          </p>
          <p v-if="requestError" class="error-box">{{ requestError }}</p>
        </div>
      </section>
    </div>

    <section class="panel">
      <div class="panel-header">
        <h2>Historia tokenów</h2>
      </div>
      <table class="data-table">
        <thead>
          <tr>
            <th>Token</th>
            <th>Urządzenie</th>
            <th>Ważny do</th>
            <th>Próby</th>
            <th>Zużyty</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="token in tokens" :key="token.id">
            <td>{{ token.tokenHint }}</td>
            <td>{{ deviceName(token.deviceId) }}</td>
            <td>{{ new Date(token.expiresAt).toLocaleString() }}</td>
            <td>{{ token.attempts }}/{{ token.maxAttempts }}</td>
            <td>{{ token.consumedAt ? new Date(token.consumedAt).toLocaleString() : '—' }}</td>
          </tr>
        </tbody>
      </table>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { api } from '../services/api';

const devices = ref<
  Array<{
    id: string;
    name: string;
    serialNumber: string;
    hardwareUid: string | null;
    provisioningStatus: string;
  }>
>([]);
const tokens = ref<Array<Record<string, any>>>([]);
const createdToken = ref<Record<string, any> | null>(null);
const activationResult = ref<Record<string, any> | null>(null);
const requestPending = ref(false);
const requestError = ref('');
const tokenForm = reactive({ deviceId: '', expiresInMinutes: 60 });
const activation = reactive({ token: '', serialNumber: '', hardwareUid: '' });
const selectedDevice = computed(() =>
  devices.value.find((device) => device.id === tokenForm.deviceId)
);

async function load() {
  devices.value = await api<
    Array<{
      id: string;
      name: string;
      serialNumber: string;
      hardwareUid: string | null;
      provisioningStatus: string;
    }>
  >('/devices');
  tokens.value = await api<Array<Record<string, any>>>('/provisioning');
  tokenForm.deviceId ||= devices.value[0]?.id ?? '';
}

async function createToken() {
  requestPending.value = true;
  requestError.value = '';
  try {
    createdToken.value = await api<Record<string, any>>('/provisioning/tokens', {
      method: 'POST',
      body: JSON.stringify(tokenForm)
    });
    activation.token = createdToken.value.token;
    await load();
  } catch (error) {
    requestError.value = error instanceof Error ? error.message : 'Nie udało się utworzyć tokena.';
  } finally {
    requestPending.value = false;
  }
}

async function activate() {
  requestPending.value = true;
  requestError.value = '';
  activationResult.value = null;
  try {
    activationResult.value = await api<Record<string, any>>('/provisioning/activate', {
      method: 'POST',
      body: JSON.stringify(activation)
    });
    await load();
  } catch (error) {
    requestError.value = error instanceof Error ? error.message : 'Aktywacja nie powiodła się.';
  } finally {
    requestPending.value = false;
  }
}

function deviceName(id: string) {
  return devices.value.find((device) => device.id === id)?.name ?? id;
}

watch(selectedDevice, (device) => {
  if (!device) return;
  activation.serialNumber = device.serialNumber;
  activation.hardwareUid = device.hardwareUid ?? '';
});

onMounted(load);
</script>
