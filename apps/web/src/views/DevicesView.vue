<template>
  <section class="devices-page">
    <section class="devices-overview" aria-labelledby="devices-heading">
      <div class="devices-overview-copy">
        <div class="devices-overview-meta">
          <span class="devices-live-chip">
            <span aria-hidden="true" />
            Monitoring floty
          </span>
          <span>{{ onlineDevices }} z {{ devices.length }} online</span>
        </div>
        <p class="eyebrow">Zarządzanie flotą</p>
        <h2 id="devices-heading">Urządzenia floty</h2>
        <p>
          Monitoruj dostępność, wersje firmware i stan provisioningu wszystkich urządzeń STM32H753.
        </p>
        <button type="button" class="primary-button" @click="showCreateForm = !showCreateForm">
          <i :class="showCreateForm ? 'pi pi-times' : 'pi pi-plus'" aria-hidden="true" />
          {{ showCreateForm ? 'Zamknij formularz' : 'Dodaj urządzenie' }}
        </button>
      </div>

      <div class="devices-overview-stats" aria-label="Podsumowanie urządzeń">
        <div>
          <span>Wszystkie</span>
          <strong>{{ devices.length }}</strong>
          <small>w systemie</small>
        </div>
        <div>
          <span>Online</span>
          <strong>{{ onlineDevices }}</strong>
          <small>połączone</small>
        </div>
        <div>
          <span>Provisioned</span>
          <strong>{{ provisionedDevices }}</strong>
          <small>z tożsamością</small>
        </div>
        <div>
          <span>Do uwagi</span>
          <strong>{{ attentionDevices }}</strong>
          <small>offline lub nieaktywne</small>
        </div>
      </div>
    </section>

    <Transition name="device-create">
      <section v-if="showCreateForm" class="panel device-create-panel">
        <div class="device-create-copy">
          <span class="device-create-icon"><i class="pi pi-plus" aria-hidden="true" /></span>
          <div>
            <p class="panel-kicker">Nowy wpis</p>
            <h2>Dodaj urządzenie</h2>
            <p class="muted">
              Utwórz rekord urządzenia. Provisioning i poświadczenia są obsługiwane osobno.
            </p>
          </div>
        </div>

        <form class="device-create-form" @submit.prevent="createDevice">
          <label class="field">
            Device ID
            <input v-model.trim="form.deviceId" placeholder="np. stm32h753-prod-002" required />
          </label>
          <label class="field">
            Numer seryjny
            <input v-model.trim="form.serialNumber" placeholder="np. STM753-2026-0002" required />
          </label>
          <label class="field">
            Nazwa
            <input v-model.trim="form.name" placeholder="np. Linia testowa B" required />
          </label>
          <label class="field">
            AWS Thing
            <input v-model.trim="form.awsThingName" placeholder="Opcjonalnie" />
          </label>

          <p v-if="createError" class="error-box device-form-message" role="alert">
            {{ createError }}
          </p>
          <p v-if="createSuccess" class="device-success device-form-message" role="status">
            <i class="pi pi-check-circle" aria-hidden="true" />
            {{ createSuccess }}
          </p>

          <div class="device-create-actions">
            <button type="button" class="secondary-button" @click="resetCreateForm">Anuluj</button>
            <button class="primary-button" type="submit" :disabled="creatingDevice">
              <i class="pi pi-plus" aria-hidden="true" />
              {{ creatingDevice ? 'Dodawanie…' : 'Dodaj urządzenie' }}
            </button>
          </div>
        </form>
      </section>
    </Transition>

    <section class="devices-catalog" aria-labelledby="catalog-heading">
      <header class="devices-catalog-header">
        <div>
          <p class="eyebrow">Katalog floty</p>
          <h2 id="catalog-heading">Urządzenia</h2>
          <p class="muted">
            {{ filteredDevices.length }} z {{ devices.length }} widocznych urządzeń
          </p>
        </div>

        <div class="device-filters">
          <label class="device-search">
            <span class="sr-only">Szukaj urządzenia</span>
            <i class="pi pi-search" aria-hidden="true" />
            <input
              v-model.trim="searchTerm"
              type="search"
              placeholder="Szukaj po nazwie, ID lub numerze…"
            />
          </label>

          <label class="device-select-filter">
            <span class="sr-only">Status połączenia</span>
            <AppSelect v-model="connectionFilter" menu-label="Status połączenia">
              <option value="ALL">Wszystkie połączenia</option>
              <option value="ONLINE">Online</option>
              <option value="OFFLINE">Offline</option>
            </AppSelect>
          </label>

          <label class="device-select-filter">
            <span class="sr-only">Status provisioningu</span>
            <AppSelect v-model="provisioningFilter" menu-label="Status provisioningu">
              <option value="ALL">Każdy provisioning</option>
              <option value="PROVISIONED">Provisioned</option>
              <option value="NOT_STARTED">Nie rozpoczęto</option>
              <option value="TOKEN_ISSUED">Token wydany</option>
              <option value="FAILED">Nieudany</option>
            </AppSelect>
          </label>
        </div>
      </header>

      <div v-if="loadError" class="dashboard-alert" role="alert">
        <div>
          <i class="pi pi-exclamation-circle" aria-hidden="true" />
          <span>{{ loadError }}</span>
        </div>
        <button type="button" class="secondary-button" @click="load">Spróbuj ponownie</button>
      </div>

      <div v-if="loading" class="device-grid devices-modern-grid" aria-label="Ładowanie urządzeń">
        <article v-for="index in 3" :key="index" class="device-card device-card-skeleton">
          <span />
          <span />
          <span />
        </article>
      </div>

      <div v-else-if="filteredDevices.length" class="device-grid devices-modern-grid">
        <article
          v-for="device in filteredDevices"
          :key="device.id"
          class="device-card modern-device-card"
        >
          <header class="device-card-header">
            <div class="device-title-group">
              <span class="device-avatar" :class="connectionTone(device.connectionStatus)">
                <i class="pi pi-microchip" aria-hidden="true" />
              </span>
              <div>
                <h3>{{ device.name }}</h3>
                <code>{{ device.deviceId }}</code>
              </div>
            </div>
            <StatusBadge :label="device.connectionStatus" />
          </header>

          <div class="device-card-statuses">
            <StatusBadge :label="device.status" />
            <StatusBadge :label="device.provisioningStatus" />
          </div>

          <dl class="device-facts">
            <div>
              <dt><i class="pi pi-box" aria-hidden="true" />Firmware</dt>
              <dd>{{ device.firmwareVersion || 'brak danych' }}</dd>
            </div>
            <div>
              <dt><i class="pi pi-sliders-h" aria-hidden="true" />Konfiguracja</dt>
              <dd>Wersja {{ device.configurationVersion }}</dd>
            </div>
            <div>
              <dt><i class="pi pi-hashtag" aria-hidden="true" />Numer seryjny</dt>
              <dd>{{ device.serialNumber }}</dd>
            </div>
            <div>
              <dt><i class="pi pi-clock" aria-hidden="true" />Ostatni kontakt</dt>
              <dd>{{ formatDate(device.lastSeenAt) }}</dd>
            </div>
          </dl>

          <footer class="device-card-footer">
            <span class="device-connection-copy">
              <i class="device-connection-dot" :class="connectionTone(device.connectionStatus)" />
              {{ connectionDescription(device.connectionStatus) }}
            </span>
            <RouterLink class="secondary-button" :to="`/devices/${device.id}`">
              Szczegóły
              <i class="pi pi-arrow-right" aria-hidden="true" />
            </RouterLink>
          </footer>
        </article>
      </div>

      <div v-else class="devices-empty-state">
        <span><i class="pi pi-search" aria-hidden="true" /></span>
        <h3>Nie znaleziono urządzeń</h3>
        <p>Zmień kryteria wyszukiwania albo dodaj nowe urządzenie.</p>
        <button type="button" class="secondary-button" @click="clearFilters">Wyczyść filtry</button>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import AppSelect from '../components/AppSelect.vue';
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
  awsThingName?: string | null;
}

const devices = ref<Device[]>([]);
const loading = ref(true);
const loadError = ref('');
const showCreateForm = ref(false);
const creatingDevice = ref(false);
const createError = ref('');
const createSuccess = ref('');
const searchTerm = ref('');
const connectionFilter = ref('ALL');
const provisioningFilter = ref('ALL');

const form = reactive({
  deviceId: '',
  serialNumber: '',
  name: '',
  awsThingName: ''
});

const onlineDevices = computed(
  () => devices.value.filter((device) => device.connectionStatus.toUpperCase() === 'ONLINE').length
);

const provisionedDevices = computed(
  () =>
    devices.value.filter((device) => device.provisioningStatus.toUpperCase() === 'PROVISIONED')
      .length
);

const attentionDevices = computed(
  () =>
    devices.value.filter(
      (device) =>
        device.connectionStatus.toUpperCase() !== 'ONLINE' ||
        device.status.toUpperCase() !== 'ACTIVE'
    ).length
);

const filteredDevices = computed(() => {
  const query = searchTerm.value.toLocaleLowerCase('pl-PL');
  return devices.value.filter((device) => {
    const searchable = [
      device.name,
      device.deviceId,
      device.serialNumber,
      device.awsThingName ?? ''
    ]
      .join(' ')
      .toLocaleLowerCase('pl-PL');
    const matchesQuery = !query || searchable.includes(query);
    const matchesConnection =
      connectionFilter.value === 'ALL' ||
      device.connectionStatus.toUpperCase() === connectionFilter.value;
    const matchesProvisioning =
      provisioningFilter.value === 'ALL' ||
      device.provisioningStatus.toUpperCase() === provisioningFilter.value;
    return matchesQuery && matchesConnection && matchesProvisioning;
  });
});

async function load() {
  loadError.value = '';
  try {
    devices.value = await api<Device[]>('/devices');
  } catch (caught) {
    loadError.value = caught instanceof Error ? caught.message : 'Nie udało się pobrać urządzeń.';
  } finally {
    loading.value = false;
  }
}

async function createDevice() {
  creatingDevice.value = true;
  createError.value = '';
  createSuccess.value = '';
  try {
    await api<Device>('/devices', {
      method: 'POST',
      body: JSON.stringify({
        deviceId: form.deviceId,
        serialNumber: form.serialNumber,
        name: form.name,
        awsThingName: form.awsThingName || undefined
      })
    });
    createSuccess.value = `Urządzenie „${form.name}” zostało dodane.`;
    Object.assign(form, { deviceId: '', serialNumber: '', name: '', awsThingName: '' });
    await load();
  } catch (caught) {
    createError.value =
      caught instanceof Error ? caught.message : 'Nie udało się dodać urządzenia.';
  } finally {
    creatingDevice.value = false;
  }
}

function resetCreateForm() {
  Object.assign(form, { deviceId: '', serialNumber: '', name: '', awsThingName: '' });
  createError.value = '';
  createSuccess.value = '';
  showCreateForm.value = false;
}

function clearFilters() {
  searchTerm.value = '';
  connectionFilter.value = 'ALL';
  provisioningFilter.value = 'ALL';
}

function connectionTone(status: string) {
  return status.toUpperCase() === 'ONLINE' ? 'is-online' : 'is-offline';
}

function connectionDescription(status: string) {
  return status.toUpperCase() === 'ONLINE' ? 'Połączenie aktywne' : 'Brak bieżącego połączenia';
}

function formatDate(value: string | null) {
  return value
    ? new Date(value).toLocaleString('pl-PL', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
    : 'Brak danych';
}

onMounted(load);
useRealtimeRefresh(['iot.status', 'iot.telemetry', 'iot.alert'], load);
</script>

<style src="../devices.css"></style>
