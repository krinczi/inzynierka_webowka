<template>
  <section class="grid">
    <div class="panel ota-intro">
      <div>
        <p class="eyebrow">Podpisany dual-slot OTA</p>
        <h2>Repozytorium wydań STM32H753</h2>
        <p class="muted">
          Aplikacja przyjmuje wyłącznie gotowy pakiet <code>.ota.bin</code>. Sprawdza manifest OTA3,
          SHA-256 i podpis ECDSA-P256, ale nigdy nie posiada prywatnego klucza.
        </p>
      </div>
      <div v-if="trustAnchor" class="trust-card">
        <span>Klucz weryfikacyjny</span>
        <strong>{{ trustAnchor.algorithm }} · {{ trustAnchor.packageFormat }}</strong>
        <code>{{ shortHash(trustAnchor.fingerprint) }}</code>
      </div>
    </div>

    <section v-if="isAdministrator" class="panel">
      <div class="panel-header">
        <div>
          <h2>Dodaj podpisane wydanie</h2>
          <p class="muted">Maksymalny rozmiar pakietu: 512 KiB.</p>
        </div>
        <button
          class="primary-button"
          type="button"
          :disabled="!selectedFile || uploadBusy"
          @click="uploadFirmware"
        >
          <i :class="uploadBusy ? 'pi pi-spin pi-spinner' : 'pi pi-shield'" />
          {{ uploadBusy ? 'Weryfikacja…' : 'Zweryfikuj i zapisz' }}
        </button>
      </div>

      <label class="ota-dropzone" :class="{ 'has-file': selectedFile }">
        <input
          type="file"
          accept=".ota.bin,application/octet-stream"
          :disabled="uploadBusy"
          @change="selectFile"
        />
        <i class="pi pi-cloud-upload" />
        <span v-if="selectedFile">
          <strong>{{ selectedFile.name }}</strong>
          <small>{{ formatBytes(selectedFile.size) }}</small>
        </span>
        <span v-else>
          <strong>Wybierz podpisany pakiet OTA3</strong>
          <small>Plik jest przekazywany bezpośrednio do API i nie trafia do repozytorium.</small>
        </span>
      </label>
    </section>

    <p v-if="successMessage" class="success-box">{{ successMessage }}</p>
    <p v-if="errorMessage" class="error-box">{{ errorMessage }}</p>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h2>Wdrożenie na urządzenie</h2>
          <p class="muted">AWS IoT Job powstaje dopiero po wskazaniu urządzenia i wydania.</p>
        </div>
        <label class="field device-picker">
          Urządzenie
          <select v-model="selectedDeviceId">
            <option value="" disabled>Wybierz urządzenie</option>
            <option v-for="device in devices" :key="device.id" :value="device.id">
              {{ device.name }} · {{ device.deviceId }}
            </option>
          </select>
        </label>
      </div>

      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Wersja</th>
              <th>Pakiet</th>
              <th>Integralność</th>
              <th>Magazyn</th>
              <th>Podpis</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in firmware" :key="entry.id">
              <td>
                <strong>v{{ entry.imageVersion }}</strong>
                <small class="muted ota-cell-detail">{{ formatBytes(entry.sizeBytes) }}</small>
              </td>
              <td>
                {{ entry.fileName }}
                <code class="ota-cell-detail">{{ shortHash(entry.checksum) }}</code>
              </td>
              <td><StatusBadge label="VALID" /></td>
              <td>
                <StatusBadge :label="entry.storageStatus" />
                <small v-if="!entry.deployable" class="muted ota-cell-detail">
                  {{ entry.storageStatus === 'VALIDATED' ? 'S3 nie jest skonfigurowane' : '' }}
                </small>
              </td>
              <td>
                <code>{{ shortHash(entry.signingKeyFingerprint) }}</code>
              </td>
              <td>
                <button
                  class="primary-button"
                  type="button"
                  :disabled="!entry.deployable || !selectedDeviceId || deployBusy === entry.id"
                  @click="deploy(entry)"
                >
                  <i :class="deployBusy === entry.id ? 'pi pi-spin pi-spinner' : 'pi pi-send'" />
                  Wdróż
                </button>
              </td>
            </tr>
            <tr v-if="firmware.length === 0">
              <td colspan="6"><p class="empty-state">Brak zweryfikowanych wydań.</p></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import StatusBadge from '../components/StatusBadge.vue';
import { api } from '../services/api';
import { useAuthStore } from '../stores/auth';

interface FirmwareEntry {
  id: string;
  version: string;
  imageVersion: number;
  fileName: string;
  sizeBytes: number;
  checksum: string;
  payloadChecksum: string;
  signingKeyFingerprint: string;
  storageStatus: 'VALIDATED' | 'UPLOADED';
  deployable: boolean;
}

interface DeviceEntry {
  id: string;
  deviceId: string;
  name: string;
}

interface TrustAnchor {
  algorithm: string;
  packageFormat: string;
  fingerprint: string;
}

const auth = useAuthStore();
const firmware = ref<FirmwareEntry[]>([]);
const devices = ref<DeviceEntry[]>([]);
const trustAnchor = ref<TrustAnchor | null>(null);
const selectedFile = ref<File | null>(null);
const selectedDeviceId = ref('');
const uploadBusy = ref(false);
const deployBusy = ref('');
const successMessage = ref('');
const errorMessage = ref('');
const isAdministrator = computed(() => auth.user?.systemRole === 'SYSTEM_ADMIN');

async function load() {
  const [firmwareList, deviceList, trustAnchorInfo] = await Promise.all([
    api<FirmwareEntry[]>('/firmware'),
    api<DeviceEntry[]>('/devices'),
    api<TrustAnchor>('/firmware/trust-anchor')
  ]);
  firmware.value = firmwareList;
  devices.value = deviceList;
  trustAnchor.value = trustAnchorInfo;
  selectedDeviceId.value ||= deviceList[0]?.id ?? '';
}

function selectFile(event: Event) {
  const input = event.target as HTMLInputElement;
  selectedFile.value = input.files?.[0] ?? null;
  successMessage.value = '';
  errorMessage.value = '';
}

async function uploadFirmware() {
  if (!selectedFile.value) return;
  uploadBusy.value = true;
  successMessage.value = '';
  errorMessage.value = '';
  try {
    const body = new FormData();
    body.append('file', selectedFile.value);
    const result = await api<FirmwareEntry>('/firmware/upload', {
      method: 'POST',
      body
    });
    successMessage.value =
      result.storageStatus === 'UPLOADED'
        ? `Firmware v${result.imageVersion} zweryfikowano i zapisano w S3.`
        : `Firmware v${result.imageVersion} jest poprawny. Skonfiguruj S3, aby umożliwić wdrożenie.`;
    selectedFile.value = null;
    await load();
  } catch (error) {
    errorMessage.value =
      error instanceof Error ? error.message : 'Nie udało się zweryfikować pakietu OTA.';
  } finally {
    uploadBusy.value = false;
  }
}

async function deploy(entry: FirmwareEntry) {
  if (!selectedDeviceId.value || !entry.deployable) return;
  const device = devices.value.find((candidate) => candidate.id === selectedDeviceId.value);
  if (
    !window.confirm(
      `Utworzyć AWS IoT Job dla ${device?.name ?? 'urządzenia'} i wersji v${entry.imageVersion}?`
    )
  ) {
    return;
  }

  deployBusy.value = entry.id;
  successMessage.value = '';
  errorMessage.value = '';
  try {
    const job = await api<{ id: string; awsJobId: string }>('/jobs', {
      method: 'POST',
      body: JSON.stringify({
        deviceId: selectedDeviceId.value,
        type: 'FIRMWARE_UPDATE',
        firmwareId: entry.id
      })
    });
    successMessage.value = `Utworzono ${job.awsJobId}. Postęp jest dostępny w zakładce Joby.`;
  } catch (error) {
    errorMessage.value =
      error instanceof Error ? error.message : 'Nie udało się utworzyć AWS IoT Job.';
  } finally {
    deployBusy.value = '';
  }
}

function shortHash(value: string) {
  const normalized = value.replace(/^sha256:/u, '');
  return `${normalized.slice(0, 12)}…${normalized.slice(-8)}`;
}

function formatBytes(value: number) {
  return `${(value / 1024).toFixed(1)} KiB`;
}

onMounted(load);
</script>

<style scoped>
.ota-intro {
  display: flex;
  justify-content: space-between;
  gap: 24px;
  align-items: center;
}

.ota-intro h2 {
  margin: 0 0 8px;
}

.ota-intro p {
  max-width: 760px;
  margin-bottom: 0;
}

.trust-card {
  min-width: 270px;
  display: grid;
  gap: 6px;
  padding: 14px;
  border: 1px solid #bfdbfe;
  border-radius: 8px;
  background: #eff6ff;
}

.trust-card span,
.trust-card code,
.ota-cell-detail {
  display: block;
  font-size: 0.78rem;
}

.ota-dropzone {
  min-height: 126px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 20px;
  border: 1px dashed #94a3b8;
  border-radius: 8px;
  background: #f8fafc;
  cursor: pointer;
  text-align: left;
}

.ota-dropzone.has-file {
  border-color: #16a34a;
  background: #f0fdf4;
}

.ota-dropzone input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.ota-dropzone i {
  font-size: 2rem;
  color: #2563eb;
}

.ota-dropzone span {
  display: grid;
  gap: 5px;
}

.device-picker {
  min-width: min(360px, 100%);
}

.table-scroll {
  overflow-x: auto;
}

.success-box {
  margin: 0;
  padding: 12px 14px;
  border: 1px solid #bbf7d0;
  border-radius: 8px;
  background: #f0fdf4;
  color: #166534;
  font-weight: 700;
}

@media (max-width: 820px) {
  .ota-intro {
    align-items: stretch;
    flex-direction: column;
  }
}
</style>
