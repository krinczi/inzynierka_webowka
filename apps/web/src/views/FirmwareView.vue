<template>
  <section class="firmware-page" :class="{ 'is-loading': isLoading }">
    <header class="firmware-overview">
      <div class="firmware-overview-copy">
        <div class="firmware-overview-meta">
          <span class="firmware-ota-chip"><span /> Podpisany dual-slot OTA</span>
          <span>{{ lastUpdateLabel }}</span>
        </div>
        <p class="eyebrow">Łańcuch zaufania</p>
        <h2>Wersje firmware</h2>
        <p>
          Repozytorium dopuszcza wyłącznie pakiety OTA3 z poprawnym SHA-256 i podpisem ECDSA-P256.
          Klucz prywatny nigdy nie trafia do aplikacji ani urządzenia.
        </p>
        <button class="primary-button" type="button" :disabled="isLoading" @click="load(true)">
          <i :class="isLoading ? 'pi pi-spin pi-spinner' : 'pi pi-refresh'" />
          {{ isLoading ? 'Pobieranie…' : 'Odśwież repozytorium' }}
        </button>
      </div>

      <div class="firmware-overview-stats" aria-label="Podsumowanie firmware">
        <div>
          <span>Wydania</span>
          <strong>{{ firmware.length }}</strong>
          <small>zweryfikowanych pakietów</small>
        </div>
        <div>
          <span>Gotowe do wdrożenia</span>
          <strong>{{ deployableCount }}</strong>
          <small>podpis i magazyn potwierdzone</small>
        </div>
        <div>
          <span>Najnowszy obraz</span>
          <strong>v{{ latestImageVersion }}</strong>
          <small>wersja monotoniczna</small>
        </div>
        <div>
          <span>Aktywne OTA</span>
          <strong>{{ activeOtaJobs }}</strong>
          <small>jobów w toku</small>
        </div>
      </div>
    </header>

    <div v-if="pageError" class="firmware-alert" role="alert">
      <div>
        <i class="pi pi-exclamation-triangle" /> <span>{{ pageError }}</span>
      </div>
      <button class="secondary-button compact-button" type="button" @click="load(true)">
        Spróbuj ponownie
      </button>
    </div>

    <section class="panel firmware-trust-panel" aria-labelledby="trust-title">
      <div class="firmware-section-heading">
        <div>
          <p class="eyebrow">Weryfikacja end-to-end</p>
          <h2 id="trust-title">Łańcuch zaufania firmware</h2>
          <p>Ten sam publiczny trust anchor chroni pakiet w aplikacji, jobie i bootloaderze.</p>
        </div>
        <span class="firmware-trust-status"><span /> Trust anchor aktywny</span>
      </div>

      <div class="firmware-trust-flow">
        <article v-for="(step, index) in trustSteps" :key="step.title">
          <span><i :class="step.icon" /></span>
          <div>
            <small>0{{ index + 1 }}</small
            ><strong>{{ step.title }}</strong>
            <p>{{ step.text }}</p>
          </div>
          <i v-if="index < trustSteps.length - 1" class="pi pi-arrow-right" />
        </article>
      </div>

      <div v-if="trustAnchor" class="firmware-trust-anchor">
        <span><i class="pi pi-key" /></span>
        <div>
          <small>Klucz weryfikacyjny</small>
          <strong>{{ trustAnchor.algorithm }} · {{ trustAnchor.packageFormat }}</strong>
        </div>
        <code>{{ shortHash(trustAnchor.fingerprint) }}</code>
      </div>
    </section>

    <section
      v-if="isAdministrator"
      class="panel firmware-upload-panel"
      aria-labelledby="upload-title"
    >
      <div class="firmware-card-heading">
        <span><i class="pi pi-cloud-upload" /></span>
        <div>
          <p class="eyebrow">Nowe wydanie</p>
          <h2 id="upload-title">Zweryfikuj i dodaj pakiet</h2>
          <p>API analizuje manifest OTA3, sumy kontrolne i podpis przed zapisem artefaktu.</p>
        </div>
        <span class="firmware-admin-chip"><i class="pi pi-lock" /> Administrator</span>
      </div>

      <label
        class="firmware-dropzone"
        :class="{ 'has-file': selectedFile, 'has-error': fileError }"
        @dragover.prevent
        @drop.prevent="selectDroppedFile"
      >
        <input
          ref="fileInput"
          type="file"
          accept=".ota.bin,application/octet-stream"
          :disabled="uploadBusy"
          @change="selectFile"
        />
        <span class="firmware-dropzone-icon">
          <i :class="selectedFile ? 'pi pi-file-check' : 'pi pi-cloud-upload'" />
        </span>
        <span v-if="selectedFile" class="firmware-dropzone-copy">
          <small>Wybrany pakiet</small>
          <strong>{{ selectedFile.name }}</strong>
          <span>
            {{ formatBytes(selectedFile.size) }} ·
            {{ fileError || 'gotowy do weryfikacji' }}
          </span>
        </span>
        <span v-else class="firmware-dropzone-copy">
          <small>Pakiet OTA3</small>
          <strong>Upuść plik lub wybierz z dysku</strong>
          <span>Wyłącznie <code>.ota.bin</code>, maksymalnie 512 KiB.</span>
        </span>
        <button
          v-if="selectedFile"
          class="secondary-button compact-button"
          type="button"
          :disabled="uploadBusy"
          @click.prevent="clearFile"
        >
          <i class="pi pi-times" /> Usuń
        </button>
      </label>

      <div class="firmware-security-notes">
        <div>
          <i class="pi pi-check-circle" />
          <span><strong>Manifest OTA3</strong><small>format i metadane obrazu</small></span>
        </div>
        <div>
          <i class="pi pi-check-circle" />
          <span><strong>SHA-256</strong><small>integralność całego pakietu</small></span>
        </div>
        <div>
          <i class="pi pi-check-circle" />
          <span><strong>ECDSA-P256</strong><small>autentyczność wydawcy</small></span>
        </div>
        <div>
          <i class="pi pi-check-circle" />
          <span><strong>Limit 512 KiB</strong><small>zgodność z układem Flash</small></span>
        </div>
      </div>

      <div v-if="fileError" class="firmware-feedback is-error" role="alert">
        <i class="pi pi-exclamation-circle" /> <span>{{ fileError }}</span>
      </div>
      <div v-if="successMessage" class="firmware-feedback is-success" role="status">
        <i class="pi pi-check-circle" /> <span>{{ successMessage }}</span>
      </div>
      <div v-if="errorMessage" class="firmware-feedback is-error" role="alert">
        <i class="pi pi-times-circle" /> <span>{{ errorMessage }}</span>
      </div>

      <footer class="firmware-upload-footer">
        <p>
          <i class="pi pi-info-circle" /> Plik nie trafia do Git — jest przekazywany bezpośrednio do
          API.
        </p>
        <button
          class="primary-button"
          type="button"
          :disabled="!selectedFile || Boolean(fileError) || uploadBusy"
          @click="uploadFirmware"
        >
          <i :class="uploadBusy ? 'pi pi-spin pi-spinner' : 'pi pi-shield'" />
          {{ uploadBusy ? 'Weryfikacja…' : 'Zweryfikuj i zapisz' }}
        </button>
      </footer>
    </section>

    <section class="panel firmware-repository-panel" aria-labelledby="repository-title">
      <div class="firmware-repository-heading">
        <div>
          <p class="eyebrow">Repozytorium wydań</p>
          <h2 id="repository-title">Podpisane pakiety STM32H753</h2>
          <p>Wybierz urządzenie, a następnie utwórz kontrolowany AWS IoT Job dla wydania.</p>
        </div>
        <label class="firmware-device-picker">
          <span>Urządzenie docelowe</span>
          <span>
            <i class="pi pi-microchip" />
            <AppSelect v-model="selectedDeviceId" menu-label="Urządzenia docelowe">
              <option value="" disabled>Wybierz urządzenie</option>
              <option v-for="device in devices" :key="device.id" :value="device.id">
                {{ device.name }} · v{{ device.firmwareVersion }}
              </option>
            </AppSelect>
          </span>
        </label>
      </div>

      <div v-if="selectedDevice" class="firmware-target-summary">
        <span><i class="pi pi-microchip" /></span>
        <div>
          <small>Cel wdrożenia</small><strong>{{ selectedDevice.name }}</strong>
          <p>{{ selectedDevice.deviceId }}</p>
        </div>
        <div>
          <small>Obecny firmware</small><strong>v{{ selectedDevice.firmwareVersion }}</strong>
          <p>
            {{
              selectedDevice.connectionStatus === 'ONLINE'
                ? 'Urządzenie online'
                : 'Urządzenie offline'
            }}
          </p>
        </div>
        <RouterLink to="/jobs" class="secondary-button compact-button">
          <i class="pi pi-briefcase" /> Zobacz joby
        </RouterLink>
      </div>

      <div v-if="firmware.length" class="firmware-release-list">
        <article v-for="entry in firmware" :key="entry.id" class="firmware-release-card">
          <header>
            <span class="firmware-version">v{{ entry.imageVersion }}</span>
            <div>
              <small>Podpisany pakiet OTA3</small>
              <strong>{{ entry.fileName }}</strong>
              <time :datetime="entry.createdAt">Dodano {{ formatDateTime(entry.createdAt) }}</time>
            </div>
            <span
              :class="[
                'firmware-deploy-chip',
                entry.releaseStatus === 'DEPRECATED'
                  ? 'is-local'
                  : entry.deployable
                    ? 'is-ready'
                    : 'is-local'
              ]"
            >
              <span />
              {{
                entry.releaseStatus === 'DEPRECATED'
                  ? 'Wycofany'
                  : entry.deployable
                    ? 'Gotowy'
                    : 'Tylko lokalnie'
              }}
            </span>
          </header>

          <div class="firmware-release-details">
            <div>
              <small>Rozmiar</small><strong>{{ formatBytes(entry.sizeBytes) }}</strong>
            </div>
            <div><small>Integralność</small><strong>SHA-256 poprawny</strong></div>
            <div>
              <small>Magazyn</small><strong>{{ storageLabel(entry.storageStatus) }}</strong>
            </div>
            <div>
              <small>Podpis</small><code>{{ shortHash(entry.signingKeyFingerprint) }}</code>
            </div>
          </div>

          <div class="firmware-hash-row">
            <span><i class="pi pi-hashtag" /> Suma pakietu</span>
            <code>{{ shortHash(entry.checksum) }}</code>
          </div>

          <footer>
            <p v-if="deploymentBlockReason(entry)">
              <i class="pi pi-info-circle" /> {{ deploymentBlockReason(entry) }}
            </p>
            <p v-else>
              <i class="pi pi-shield" /> {{ deploymentActionLabel(entry) }} jest dozwolony.
            </p>
            <button
              class="primary-button"
              type="button"
              :disabled="!canDeploy(entry) || deployBusy === entry.id"
              @click="deploy(entry)"
            >
              <i :class="deployBusy === entry.id ? 'pi pi-spin pi-spinner' : 'pi pi-send'" />
              {{
                deployBusy === entry.id
                  ? 'Tworzenie…'
                  : isRollback(entry)
                    ? 'Autoryzuj rollback'
                    : 'Utwórz job OTA'
              }}
            </button>
            <button
              v-if="isAdministrator"
              class="secondary-button"
              type="button"
              :disabled="releaseBusy === entry.id"
              @click="toggleReleaseStatus(entry)"
            >
              <i :class="releaseBusy === entry.id ? 'pi pi-spin pi-spinner' : 'pi pi-ban'" />
              {{ entry.releaseStatus === 'DEPRECATED' ? 'Przywróć wydanie' : 'Wycofaj wydanie' }}
            </button>
          </footer>
        </article>
      </div>

      <div v-else class="firmware-empty-state">
        <span><i class="pi pi-box" /></span>
        <h3>Brak zweryfikowanych wydań</h3>
        <p>Dodaj pierwszy podpisany pakiet OTA3, aby rozpocząć bezpieczne wdrażanie.</p>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import AppSelect from '../components/AppSelect.vue';
import { api } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';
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
  s3Key?: string;
  storageStatus: 'VALIDATED' | 'UPLOADED';
  releaseStatus: 'ACTIVE' | 'DEPRECATED';
  deprecatedAt: string | null;
  deprecatedByUserId: string | null;
  deployable: boolean;
  createdAt: string;
}

interface DeviceEntry {
  id: string;
  deviceId: string;
  name: string;
  firmwareVersion: string;
  connectionStatus: string;
  hardwareUid: string | null;
  configuration: { desired: { firmware: { allowRollback: boolean } } };
}

interface TrustAnchor {
  algorithm: string;
  packageFormat: string;
  fingerprint: string;
}

interface JobEntry {
  id: string;
  type: string;
  status: string;
}

const trustSteps = [
  {
    title: 'Pakiet OTA3',
    text: 'Manifest opisuje obraz i jego wersję.',
    icon: 'pi pi-box'
  },
  {
    title: 'SHA-256',
    text: 'Integralność manifestu i payloadu.',
    icon: 'pi pi-hashtag'
  },
  {
    title: 'ECDSA-P256',
    text: 'Podpis potwierdza autentycznego wydawcę.',
    icon: 'pi pi-verified'
  },
  {
    title: 'HTTPS i AWS Job',
    text: 'Kontrolowana dystrybucja do Thing.',
    icon: 'pi pi-cloud'
  },
  {
    title: 'Bootloader',
    text: 'Ponowna weryfikacja przed uruchomieniem.',
    icon: 'pi pi-shield'
  }
];

const auth = useAuthStore();
const firmware = ref<FirmwareEntry[]>([]);
const devices = ref<DeviceEntry[]>([]);
const jobs = ref<JobEntry[]>([]);
const trustAnchor = ref<TrustAnchor | null>(null);
const selectedFile = ref<File | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const selectedDeviceId = ref('');
const uploadBusy = ref(false);
const deployBusy = ref('');
const releaseBusy = ref('');
const isLoading = ref(false);
const pageError = ref('');
const successMessage = ref('');
const errorMessage = ref('');
const lastLoadedAt = ref<Date | null>(null);

const isAdministrator = computed(() => auth.user?.systemRole === 'SYSTEM_ADMIN');
const selectedDevice = computed(() =>
  devices.value.find((device) => device.id === selectedDeviceId.value)
);
const deployableCount = computed(() => firmware.value.filter((entry) => entry.deployable).length);
const latestImageVersion = computed(() =>
  firmware.value.length ? Math.max(...firmware.value.map((entry) => entry.imageVersion)) : '—'
);
const activeOtaJobs = computed(
  () =>
    jobs.value.filter(
      (job) =>
        job.type === 'FIRMWARE_UPDATE' && !terminalStatuses.includes(job.status.toUpperCase())
    ).length
);
const fileError = computed(() => {
  if (!selectedFile.value) return '';
  if (!selectedFile.value.name.toLowerCase().endsWith('.ota.bin'))
    return 'Plik musi mieć rozszerzenie .ota.bin.';
  if (selectedFile.value.size <= 0) return 'Wybrany plik jest pusty.';
  if (selectedFile.value.size > 512 * 1024) return 'Pakiet przekracza maksymalny rozmiar 512 KiB.';
  return '';
});
const lastUpdateLabel = computed(() =>
  lastLoadedAt.value
    ? `Stan ${new Intl.DateTimeFormat('pl-PL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(lastLoadedAt.value)}`
    : 'Oczekiwanie na dane'
);

const terminalStatuses = [
  'SUCCEEDED',
  'FAILED',
  'ROLLED_BACK',
  'REJECTED',
  'CANCELED',
  'TIMED_OUT'
];

function selectedFirmwareVersion() {
  const version = Number(selectedDevice.value?.firmwareVersion);
  return Number.isSafeInteger(version) && version >= 0 ? version : null;
}

function isRollback(entry: FirmwareEntry) {
  const currentVersion = selectedFirmwareVersion();
  return currentVersion !== null && entry.imageVersion < currentVersion;
}

function deploymentBlockReason(entry: FirmwareEntry) {
  if (!entry.deployable) return 'Pakiet nie jest gotowy do wdrożenia w S3.';
  if (!selectedDevice.value) return 'Wybierz urządzenie docelowe.';
  const currentVersion = selectedFirmwareVersion();
  if (currentVersion === null) return 'Nie można potwierdzić bieżącej wersji urządzenia.';
  if (entry.imageVersion === currentVersion) return 'Ta wersja jest już zainstalowana.';
  if (
    entry.imageVersion < currentVersion &&
    (!selectedDevice.value.hardwareUid ||
      !selectedDevice.value.configuration.desired.firmware.allowRollback)
  ) {
    return 'Starsza wersja jest zablokowana przez anti-rollback urządzenia.';
  }
  return null;
}

function canDeploy(entry: FirmwareEntry) {
  return deploymentBlockReason(entry) === null;
}

function deploymentActionLabel(entry: FirmwareEntry) {
  return isRollback(entry) ? 'Kontrolowany rollback' : 'Aktualizacja do nowszej wersji';
}

async function load(showProgress = false) {
  if (showProgress) isLoading.value = true;
  pageError.value = '';
  try {
    const [firmwareList, deviceList, trustAnchorInfo, jobList] = await Promise.all([
      api<FirmwareEntry[]>('/firmware'),
      api<DeviceEntry[]>('/devices'),
      api<TrustAnchor>('/firmware/trust-anchor'),
      api<JobEntry[]>('/jobs')
    ]);
    firmware.value = firmwareList;
    devices.value = deviceList;
    trustAnchor.value = trustAnchorInfo;
    jobs.value = jobList;
    if (!devices.value.some((device) => device.id === selectedDeviceId.value)) {
      selectedDeviceId.value = devices.value[0]?.id ?? '';
    }
    lastLoadedAt.value = new Date();
  } catch (error) {
    pageError.value =
      error instanceof Error ? error.message : 'Nie udało się pobrać repozytorium firmware.';
  } finally {
    if (showProgress) isLoading.value = false;
  }
}

function selectFile(event: Event) {
  const input = event.target as HTMLInputElement;
  selectedFile.value = input.files?.[0] ?? null;
  clearMessages();
}

function selectDroppedFile(event: DragEvent) {
  if (uploadBusy.value) return;
  selectedFile.value = event.dataTransfer?.files?.[0] ?? null;
  clearMessages();
}

function clearFile() {
  selectedFile.value = null;
  if (fileInput.value) fileInput.value.value = '';
  clearMessages();
}

function resetFileInput() {
  selectedFile.value = null;
  if (fileInput.value) fileInput.value.value = '';
}

function clearMessages() {
  successMessage.value = '';
  errorMessage.value = '';
}

async function uploadFirmware() {
  if (!selectedFile.value || fileError.value) return;
  uploadBusy.value = true;
  clearMessages();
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
    resetFileInput();
    await load();
  } catch (error) {
    errorMessage.value =
      error instanceof Error ? error.message : 'Nie udało się zweryfikować pakietu OTA.';
  } finally {
    uploadBusy.value = false;
  }
}

async function deploy(entry: FirmwareEntry) {
  const blockReason = deploymentBlockReason(entry);
  if (blockReason) {
    errorMessage.value = blockReason;
    return;
  }
  const device = selectedDevice.value;
  const rollback = isRollback(entry);
  if (
    !window.confirm(
      `${rollback ? 'Autoryzować rollback' : 'Utworzyć AWS IoT Job'} dla ${device?.name ?? 'urządzenia'} i wersji v${entry.imageVersion}?`
    )
  )
    return;
  deployBusy.value = entry.id;
  clearMessages();
  try {
    const job = await api<{ id: string; awsJobId: string }>(rollback ? '/jobs/rollback' : '/jobs', {
      method: 'POST',
      body: JSON.stringify(
        rollback
          ? {
              deviceId: selectedDeviceId.value,
              firmwareId: entry.id,
              confirm: true,
              hardwareUid: device!.hardwareUid
            }
          : {
              deviceId: selectedDeviceId.value,
              type: 'FIRMWARE_UPDATE',
              firmwareId: entry.id
            }
      )
    });
    successMessage.value = `Utworzono ${job.awsJobId}. Postęp jest dostępny w zakładce Joby.`;
    await load();
  } catch (error) {
    errorMessage.value =
      error instanceof Error ? error.message : 'Nie udało się utworzyć AWS IoT Job.';
  } finally {
    deployBusy.value = '';
  }
}

async function toggleReleaseStatus(entry: FirmwareEntry) {
  const deprecating = entry.releaseStatus !== 'DEPRECATED';
  if (
    !window.confirm(
      deprecating
        ? `Wycofać wydanie v${entry.imageVersion}? Nie będzie można tworzyć z niego nowych jobów.`
        : `Ponownie dopuścić wydanie v${entry.imageVersion} do wdrożeń?`
    )
  )
    return;
  releaseBusy.value = entry.id;
  clearMessages();
  try {
    const result = await api<{
      canceledJobIds?: string[];
      blockedJobs?: unknown[];
    }>(`/firmware/${entry.id}/${deprecating ? 'deprecate' : 'restore'}`, {
      method: 'PATCH',
      body: JSON.stringify({ confirm: true, cancelActiveJobs: deprecating })
    });
    successMessage.value = deprecating
      ? `Wydanie v${entry.imageVersion} wycofano; zażądano anulowania ${result.canceledJobIds?.length ?? 0} aktywnych jobów${result.blockedJobs?.length ? `, ${result.blockedJobs.length} jest już w fazie nieprzerywalnej` : ''}.`
      : `Wydanie v${entry.imageVersion} ponownie dopuszczono do wdrożeń.`;
    await load();
  } catch (error) {
    errorMessage.value =
      error instanceof Error ? error.message : 'Nie udało się zmienić stanu wydania.';
  } finally {
    releaseBusy.value = '';
  }
}

function shortHash(value: string) {
  const normalized = value.replace(/^sha256:/u, '');
  return normalized.length > 22 ? `${normalized.slice(0, 12)}…${normalized.slice(-8)}` : normalized;
}

function formatBytes(value: number) {
  return `${(value / 1024).toFixed(1)} KiB`;
}

function storageLabel(status: FirmwareEntry['storageStatus']) {
  return status === 'UPLOADED' ? 'S3 · przesłany' : 'Zweryfikowany lokalnie';
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('pl-PL', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value));
}

onMounted(() => load(true));
useRealtimeRefresh(['iot.job.result'], () => load(false));
</script>

<style src="../firmware.css"></style>
