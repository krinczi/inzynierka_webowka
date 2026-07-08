<template>
  <section class="grid">
    <div class="two-column">
      <section class="panel">
        <div class="panel-header">
          <h2>Token aktywacyjny</h2>
          <button class="primary-button" type="button" @click="createToken">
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
            <input v-model.number="tokenForm.expiresInMinutes" type="number" min="5" max="1440" />
          </label>
          <p v-if="createdToken" class="metric-chip">{{ createdToken.token }}</p>
        </div>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h2>Aktywacja urządzenia</h2>
          <button class="secondary-button" type="button" @click="activate">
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
          <p v-if="activationResult" class="metric-chip">
            {{ activationResult.provisioningStatus }}
          </p>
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
            <td>{{ token.token }}</td>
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
import { onMounted, reactive, ref } from 'vue';
import { api } from '../services/api';

const devices = ref<Array<{ id: string; name: string }>>([]);
const tokens = ref<Array<Record<string, any>>>([]);
const createdToken = ref<Record<string, any> | null>(null);
const activationResult = ref<Record<string, any> | null>(null);
const tokenForm = reactive({ deviceId: '', expiresInMinutes: 60 });
const activation = reactive({ token: '', serialNumber: '' });

async function load() {
  devices.value = await api<Array<{ id: string; name: string }>>('/devices');
  tokens.value = await api<Array<Record<string, any>>>('/provisioning');
  tokenForm.deviceId ||= devices.value[0]?.id ?? '';
}

async function createToken() {
  createdToken.value = await api<Record<string, any>>('/provisioning/tokens', {
    method: 'POST',
    body: JSON.stringify(tokenForm)
  });
  activation.token = createdToken.value.token;
  await load();
}

async function activate() {
  activationResult.value = await api<Record<string, any>>('/provisioning/activate', {
    method: 'POST',
    body: JSON.stringify(activation)
  });
  await load();
}

function deviceName(id: string) {
  return devices.value.find((device) => device.id === id)?.name ?? id;
}

onMounted(load);
</script>
