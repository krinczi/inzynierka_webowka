<template>
  <section class="grid">
    <div class="panel">
      <div class="panel-header">
        <h2>Filtry zdarzeń</h2>
        <button class="primary-button" type="button" @click="load">
          <i class="pi pi-filter" />
          Zastosuj
        </button>
      </div>
      <div class="form-row">
        <label class="field">
          Urządzenie
          <select v-model="filters.deviceId">
            <option value="">Wszystkie</option>
            <option v-for="device in devices" :key="device.id" :value="device.id">
              {{ device.name }}
            </option>
          </select>
        </label>
        <label class="field">
          Poziom
          <select v-model="filters.severity">
            <option value="">Wszystkie</option>
            <option>INFO</option>
            <option>WARNING</option>
            <option>ALARM</option>
            <option>CRITICAL</option>
          </select>
        </label>
        <label class="field">
          Status
          <select v-model="filters.status">
            <option value="">Wszystkie</option>
            <option>NEW</option>
            <option>ACKNOWLEDGED</option>
            <option>RESOLVED</option>
          </select>
        </label>
        <label class="field">
          Kod
          <input v-model="filters.code" />
        </label>
      </div>
    </div>

    <section class="panel">
      <table class="data-table">
        <thead>
          <tr>
            <th>Poziom</th>
            <th>Kod</th>
            <th>Komunikat</th>
            <th>Status</th>
            <th>Czas</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="event in events" :key="event.id">
            <td><StatusBadge :label="event.severity" /></td>
            <td>{{ event.code }}</td>
            <td>{{ event.message }}</td>
            <td><StatusBadge :label="event.status" /></td>
            <td>{{ new Date(event.createdAt).toLocaleString() }}</td>
            <td>
              <button
                v-if="event.status === 'NEW'"
                class="secondary-button"
                type="button"
                @click="acknowledge(event.id)"
              >
                <i class="pi pi-check" />
                Potwierdź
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
const events = ref<Array<Record<string, any>>>([]);
const filters = reactive({
  deviceId: '',
  severity: '',
  status: '',
  code: ''
});

async function load() {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  events.value = await api<Array<Record<string, any>>>(`/events?${params.toString()}`);
}

async function acknowledge(id: string) {
  await api(`/events/${id}/acknowledge`, { method: 'PATCH' });
  await load();
}

async function refreshLiveData() {
  devices.value = await api<Array<{ id: string; name: string }>>('/devices');
  await load();
}

onMounted(refreshLiveData);
useRealtimeRefresh(['iot.alert', 'iot.status'], refreshLiveData);
</script>
