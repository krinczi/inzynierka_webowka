<template>
  <section class="jobs-page" :class="{ 'is-loading': isLoading }">
    <header class="jobs-overview">
      <div class="jobs-overview-copy">
        <div class="jobs-overview-meta">
          <span class="jobs-aws-chip"><span /> AWS IoT Jobs</span>
          <span>{{ lastUpdateLabel }}</span>
        </div>
        <p class="eyebrow">Zdalne operacje</p>
        <h2>Zadania zdalne</h2>
        <p>
          Uruchamiaj aktualizacje OTA i operacje serwisowe, obserwuj każdą fazę wykonania oraz
          reaguj na błędy bez utraty śladu audytowego.
        </p>
        <div class="toolbar">
          <button class="primary-button" type="button" :disabled="isLoading" @click="load(true)">
            <i :class="isLoading ? 'pi pi-spin pi-spinner' : 'pi pi-refresh'" />
            {{ isLoading ? 'Pobieranie…' : 'Odśwież joby' }}
          </button>
          <button class="secondary-button" type="button" @click="exportJobs">
            <i class="pi pi-download" /> Eksport CSV
          </button>
        </div>
      </div>

      <div class="jobs-overview-stats" aria-label="Podsumowanie jobów">
        <div>
          <span>Wszystkie</span>
          <strong>{{ jobs.length }}</strong>
          <small>zarejestrowanych operacji</small>
        </div>
        <div>
          <span>Aktywne</span>
          <strong>{{ activeJobs }}</strong>
          <small>w trakcie wykonania</small>
        </div>
        <div>
          <span>Zakończone</span>
          <strong>{{ successfulJobs }}</strong>
          <small>potwierdzone przez urządzenia</small>
        </div>
        <div>
          <span>Wymagają uwagi</span>
          <strong>{{ failedJobs }}</strong>
          <small>błąd, rollback lub odrzucenie</small>
        </div>
      </div>
    </header>

    <div v-if="pageError" class="jobs-alert" role="alert">
      <div>
        <i class="pi pi-exclamation-triangle" /> <span>{{ pageError }}</span>
      </div>
      <button class="secondary-button compact-button" type="button" @click="load(true)">
        Spróbuj ponownie
      </button>
    </div>

    <section class="panel jobs-create-panel" aria-labelledby="create-job-title">
      <div class="jobs-section-heading">
        <div class="jobs-heading-copy">
          <span><i class="pi pi-send" /></span>
          <div>
            <p class="eyebrow">Nowa operacja</p>
            <h2 id="create-job-title">Utwórz job dla urządzenia</h2>
            <p>Firmware korzysta z podpisanego pakietu, pozostałe operacje mogą mieć parametr.</p>
          </div>
        </div>
        <RouterLink class="secondary-button compact-button" to="/firmware">
          <i class="pi pi-box" /> Repozytorium firmware
        </RouterLink>
      </div>

      <div class="jobs-create-grid">
        <label class="field">
          <span>Urządzenie docelowe</span>
          <span class="jobs-input-wrap">
            <i class="pi pi-microchip" />
            <AppSelect v-model="form.deviceId" menu-label="Urządzenia docelowe">
              <option value="" disabled>Wybierz urządzenie</option>
              <option v-for="device in devices" :key="device.id" :value="device.id">
                {{ device.name }} · {{ device.deviceId }}
              </option>
            </AppSelect>
          </span>
        </label>

        <label class="field">
          <span>Typ operacji</span>
          <span class="jobs-input-wrap">
            <i :class="jobTypeInfo(form.type).icon" />
            <AppSelect v-model="form.type" menu-label="Typy operacji">
              <option v-for="type in jobTypes" :key="type.value" :value="type.value">
                {{ type.label }}
              </option>
            </AppSelect>
          </span>
        </label>

        <label v-if="form.type === 'FIRMWARE_UPDATE'" class="field jobs-artifact-field">
          <span>Podpisane wydanie</span>
          <span class="jobs-input-wrap">
            <i class="pi pi-verified" />
            <AppSelect v-model="form.firmwareId" menu-label="Wydania firmware">
              <option value="" disabled>Wybierz wdrażalny pakiet</option>
              <option v-for="entry in deployableFirmware" :key="entry.id" :value="entry.id">
                v{{ entry.imageVersion }} · {{ entry.fileName }}
              </option>
            </AppSelect>
          </span>
        </label>

        <label v-else class="field jobs-artifact-field">
          <span>Parametr operacji</span>
          <span class="jobs-input-wrap">
            <i class="pi pi-sliders-h" />
            <input v-model.trim="form.s3Key" maxlength="512" placeholder="Opcjonalny parametr" />
          </span>
        </label>
      </div>

      <div class="jobs-selection-summary">
        <article>
          <span><i class="pi pi-microchip" /></span>
          <div>
            <small>Urządzenie</small>
            <strong>{{ selectedDevice?.name ?? 'Nie wybrano' }}</strong>
            <p>
              {{ selectedDevice?.connectionStatus === 'ONLINE' ? 'Online' : 'Offline' }} · firmware
              v{{ selectedDevice?.firmwareVersion ?? '—' }}
            </p>
          </div>
        </article>
        <i class="pi pi-arrow-right" />
        <article>
          <span><i :class="jobTypeInfo(form.type).icon" /></span>
          <div>
            <small>Operacja</small>
            <strong>{{ jobTypeInfo(form.type).label }}</strong>
            <p>{{ selectedArtifactLabel }}</p>
          </div>
        </article>
        <i class="pi pi-arrow-right" />
        <article>
          <span><i class="pi pi-cloud" /></span>
          <div>
            <small>Transport</small>
            <strong>AWS IoT Jobs</strong>
            <p>Kontrolowane wykonanie i status</p>
          </div>
        </article>
      </div>

      <div v-if="createValidation.length" class="jobs-validation" role="alert">
        <i class="pi pi-exclamation-circle" />
        <span>{{ createValidation[0] }}</span>
      </div>
      <div v-if="message" class="jobs-feedback is-success" role="status">
        <i class="pi pi-check-circle" /> <span>{{ message }}</span>
      </div>
      <div v-if="errorMessage" class="jobs-feedback is-error" role="alert">
        <i class="pi pi-times-circle" /> <span>{{ errorMessage }}</span>
      </div>

      <footer class="jobs-create-footer">
        <p>
          <i class="pi pi-info-circle" /> Aktualizacja firmware wymaga pakietu zweryfikowanego,
          przesłanego do S3 i nowszej wersji obrazu.
        </p>
        <button
          class="primary-button"
          type="button"
          :disabled="createPending || createValidation.length > 0"
          @click="createJob"
        >
          <i :class="createPending ? 'pi pi-spin pi-spinner' : 'pi pi-send'" />
          {{ createPending ? 'Tworzenie…' : 'Utwórz job' }}
        </button>
      </footer>
    </section>

    <section class="panel jobs-pipeline-panel" aria-labelledby="ota-pipeline-title">
      <div class="jobs-section-heading">
        <div>
          <p class="eyebrow">Cykl aktualizacji</p>
          <h2 id="ota-pipeline-title">Bezpieczny przebieg OTA</h2>
          <p>Każda faza ma jednoznaczny status, a błąd może uruchomić kontrolowany rollback.</p>
        </div>
        <span class="jobs-pipeline-chip"><span /> Dual-slot OTA</span>
      </div>
      <div class="jobs-pipeline">
        <article v-for="(step, index) in otaSteps" :key="step.title">
          <span><i :class="step.icon" /></span>
          <div>
            <small>0{{ index + 1 }}</small
            ><strong>{{ step.title }}</strong>
            <p>{{ step.text }}</p>
          </div>
          <i v-if="index < otaSteps.length - 1" class="pi pi-angle-right" />
        </article>
      </div>
    </section>

    <section class="panel jobs-list-panel" aria-labelledby="jobs-list-title">
      <div class="jobs-list-heading">
        <div>
          <p class="eyebrow">Rejestr wykonania</p>
          <h2 id="jobs-list-title">Historia jobów</h2>
          <p>Filtruj operacje i kontroluj stan zgłaszany przez AWS IoT oraz urządzenie.</p>
        </div>
        <span>{{ filteredJobs.length }} z {{ jobs.length }}</span>
      </div>

      <div class="jobs-filters">
        <label class="jobs-search">
          <span class="sr-only">Szukaj joba</span>
          <i class="pi pi-search" />
          <input v-model.trim="searchQuery" placeholder="Urządzenie, job, firmware…" />
        </label>
        <label>
          <span class="sr-only">Status joba</span>
          <AppSelect v-model="statusFilter" menu-label="Statusy jobów">
            <option value="ALL">Każdy status</option>
            <option v-for="status in availableStatuses" :key="status" :value="status">
              {{ jobStatusLabel(status) }}
            </option>
          </AppSelect>
        </label>
        <label>
          <span class="sr-only">Typ joba</span>
          <AppSelect v-model="typeFilter" menu-label="Typy jobów">
            <option value="ALL">Każdy typ</option>
            <option v-for="type in jobTypes" :key="type.value" :value="type.value">
              {{ type.label }}
            </option>
          </AppSelect>
        </label>
        <button class="secondary-button compact-button" type="button" @click="resetFilters">
          <i class="pi pi-filter-slash" /> Wyczyść
        </button>
      </div>

      <div v-if="filteredJobs.length" class="jobs-list">
        <article v-for="job in filteredJobs" :key="job.id" class="job-card">
          <header>
            <div class="job-card-identity">
              <span :class="jobTypeInfo(job.type).tone">
                <i :class="jobTypeInfo(job.type).icon" />
              </span>
              <div>
                <small>{{ jobTypeInfo(job.type).label }}</small>
                <strong>{{ deviceName(job.deviceId) }}</strong>
                <code>{{ job.awsJobId ?? shortId(job.id) }}</code>
              </div>
            </div>
            <span :class="['job-status-chip', statusTone(job.status)]">
              <span /> {{ jobStatusLabel(job.status) }}
            </span>
          </header>

          <div class="job-progress-heading">
            <span>Postęp operacji</span><strong>{{ safeProgress(job.progressPercent) }}%</strong>
          </div>
          <div class="job-progress" :title="`${safeProgress(job.progressPercent)}%`">
            <span
              :class="statusTone(job.status)"
              :style="{ width: `${safeProgress(job.progressPercent)}%` }"
            />
          </div>

          <div class="job-details-grid">
            <div>
              <small>Faza</small><strong>{{ phaseLabel(job.otaPhase) }}</strong>
            </div>
            <div>
              <small>Integralność</small><strong>{{ integrityLabel(job.integrityStatus) }}</strong>
            </div>
            <div>
              <small>Firmware</small
              ><strong>{{ job.firmwareVersion ? `v${job.firmwareVersion}` : '—' }}</strong>
            </div>
            <div>
              <small>Ponowienia</small><strong>{{ job.retryCount }}</strong>
            </div>
          </div>

          <footer>
            <time :datetime="job.updatedAt">Aktualizacja {{ formatDateTime(job.updatedAt) }}</time>
            <button
              v-if="cancelableStatuses.includes(job.status.toUpperCase())"
              class="secondary-button compact-button"
              type="button"
              :disabled="actionJobId === job.id"
              @click="cancelJob(job)"
            >
              <i :class="actionJobId === job.id ? 'pi pi-spin pi-spinner' : 'pi pi-times'" />
              Anuluj
            </button>
            <button
              v-if="job.awsJobId"
              class="secondary-button compact-button"
              type="button"
              :disabled="actionJobId === job.id"
              @click="refresh(job.id)"
            >
              <i
                :class="actionJobId === job.id ? 'pi pi-spin pi-spinner' : 'pi pi-cloud-download'"
              />
              Odśwież AWS
            </button>
            <button
              v-if="job.type !== 'FIRMWARE_UPDATE' && retryableStatuses.includes(job.status)"
              class="secondary-button compact-button"
              type="button"
              :disabled="actionJobId === job.id"
              @click="retry(job.id)"
            >
              <i :class="actionJobId === job.id ? 'pi pi-spin pi-spinner' : 'pi pi-replay'" />
              Ponów
            </button>
            <span v-if="shouldShowNoAction(job)" class="job-no-action">
              <i class="pi pi-info-circle" /> Brak AWS Job ID
            </span>
          </footer>
        </article>
      </div>

      <div v-else class="jobs-empty-state">
        <span><i class="pi pi-briefcase" /></span>
        <h3>{{ jobs.length ? 'Brak wyników' : 'Brak jobów' }}</h3>
        <p>
          {{ jobs.length ? 'Zmień kryteria filtrowania.' : 'Pierwsza operacja pojawi się tutaj.' }}
        </p>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import AppSelect from '../components/AppSelect.vue';
import { api, downloadApi } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';

type JobType = 'FIRMWARE_UPDATE' | 'SERVICE_OPERATION' | 'CONFIG_SYNC' | 'REBOOT';

interface Device {
  id: string;
  deviceId: string;
  name: string;
  connectionStatus: string;
  firmwareVersion: string;
}

interface Job {
  id: string;
  deviceId: string;
  firmwareId?: string;
  rollbackAuthorized?: boolean;
  rollbackFromVersion?: number;
  awsJobId?: string;
  type: JobType;
  status: string;
  progressPercent: number;
  otaPhase?: string;
  s3Key?: string;
  firmwareVersion?: string;
  checksum?: string;
  integrityStatus: string;
  retryCount: number;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

interface Firmware {
  id: string;
  imageVersion: number;
  fileName: string;
  deployable: boolean;
}

const jobTypes: Array<{ value: JobType; label: string; icon: string; tone: string }> = [
  {
    value: 'FIRMWARE_UPDATE',
    label: 'Aktualizacja firmware',
    icon: 'pi pi-upload',
    tone: 'type-firmware'
  },
  {
    value: 'SERVICE_OPERATION',
    label: 'Operacja serwisowa',
    icon: 'pi pi-wrench',
    tone: 'type-service'
  },
  {
    value: 'CONFIG_SYNC',
    label: 'Synchronizacja konfiguracji',
    icon: 'pi pi-sliders-h',
    tone: 'type-config'
  },
  { value: 'REBOOT', label: 'Restart urządzenia', icon: 'pi pi-refresh', tone: 'type-reboot' }
];

const otaSteps = [
  { title: 'Kolejka', text: 'AWS przypisuje job do Thing.', icon: 'pi pi-list-check' },
  {
    title: 'Pobieranie',
    text: 'STM32 pobiera artefakt przez HTTPS.',
    icon: 'pi pi-cloud-download'
  },
  { title: 'Weryfikacja', text: 'SHA-256 oraz podpis ECDSA-P256.', icon: 'pi pi-shield' },
  { title: 'Instalacja', text: 'Obraz trafia do nieaktywnego slotu.', icon: 'pi pi-cog' },
  { title: 'Trial', text: 'Nowa wersja potwierdza zdrowy start.', icon: 'pi pi-heart' },
  { title: 'Potwierdzenie', text: 'Sukces albo automatyczny rollback.', icon: 'pi pi-check-circle' }
];

const devices = ref<Device[]>([]);
const jobs = ref<Job[]>([]);
const firmware = ref<Firmware[]>([]);
const actionJobId = ref('');
const createPending = ref(false);
const isLoading = ref(false);
const pageError = ref('');
const message = ref('');
const errorMessage = ref('');
const lastLoadedAt = ref<Date | null>(null);
const searchQuery = ref('');
const statusFilter = ref('ALL');
const typeFilter = ref('ALL');
const form = reactive<{ deviceId: string; type: JobType; firmwareId: string; s3Key: string }>({
  deviceId: '',
  type: 'FIRMWARE_UPDATE',
  firmwareId: '',
  s3Key: ''
});

const selectedDevice = computed(() => devices.value.find((device) => device.id === form.deviceId));
const selectedDeviceFirmwareVersion = computed(() => {
  const version = Number(selectedDevice.value?.firmwareVersion);
  return Number.isSafeInteger(version) && version >= 0 ? version : null;
});
const deployableFirmware = computed(() =>
  firmware.value.filter(
    (entry) =>
      entry.deployable &&
      selectedDeviceFirmwareVersion.value !== null &&
      entry.imageVersion > selectedDeviceFirmwareVersion.value
  )
);
const selectedFirmware = computed(() =>
  firmware.value.find((entry) => entry.id === form.firmwareId)
);
const selectedArtifactLabel = computed(() => {
  if (form.type !== 'FIRMWARE_UPDATE') return form.s3Key || 'Bez dodatkowego parametru';
  return selectedFirmware.value
    ? `v${selectedFirmware.value.imageVersion} · ${selectedFirmware.value.fileName}`
    : 'Nie wybrano pakietu';
});
const activeJobs = computed(
  () => jobs.value.filter((job) => !terminalStatuses.includes(job.status.toUpperCase())).length
);
const successfulJobs = computed(
  () => jobs.value.filter((job) => job.status.toUpperCase() === 'SUCCEEDED').length
);
const failedJobs = computed(
  () => jobs.value.filter((job) => attentionStatuses.includes(job.status.toUpperCase())).length
);
const availableStatuses = computed(() =>
  [...new Set(jobs.value.map((job) => job.status.toUpperCase()))].sort()
);
const filteredJobs = computed(() => {
  const query = searchQuery.value.toLocaleLowerCase('pl-PL');
  return jobs.value.filter((job) => {
    const searchable = [
      job.id,
      job.awsJobId,
      job.firmwareVersion,
      job.type,
      deviceName(job.deviceId)
    ]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase('pl-PL');
    return (
      (!query || searchable.includes(query)) &&
      (statusFilter.value === 'ALL' || job.status.toUpperCase() === statusFilter.value) &&
      (typeFilter.value === 'ALL' || job.type === typeFilter.value)
    );
  });
});
const createValidation = computed(() => {
  const errors: string[] = [];
  if (!form.deviceId) errors.push('Wybierz urządzenie docelowe.');
  if (form.type === 'FIRMWARE_UPDATE') {
    if (!form.firmwareId) errors.push('Wybierz podpisane wydanie firmware.');
    else if (!selectedFirmware.value?.deployable)
      errors.push('Wybrany pakiet nie jest gotowy do wdrożenia.');
    else if (
      selectedDeviceFirmwareVersion.value === null ||
      selectedFirmware.value.imageVersion <= selectedDeviceFirmwareVersion.value
    )
      errors.push(
        'Zwykły job OTA wymaga wersji nowszej od obecnej. Starszy obraz wymaga kontrolowanego rollbacku w repozytorium firmware.'
      );
  }
  if (form.s3Key.length > 512) errors.push('Parametr operacji jest zbyt długi.');
  return errors;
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
const attentionStatuses = ['FAILED', 'ROLLED_BACK', 'REJECTED', 'TIMED_OUT'];
const retryableStatuses = ['FAILED', 'REJECTED', 'CANCELED', 'TIMED_OUT'];
const cancelableStatuses = ['QUEUED', 'DOWNLOADING', 'IN_PROGRESS', 'RETRYING'];

function shouldShowNoAction(job: Job) {
  const canCancel = cancelableStatuses.includes(job.status.toUpperCase());
  const canRetry = job.type !== 'FIRMWARE_UPDATE' && retryableStatuses.includes(job.status);
  return !job.awsJobId && !canCancel && !canRetry;
}

async function load(showProgress = false) {
  if (showProgress) isLoading.value = true;
  pageError.value = '';
  try {
    const [deviceList, jobList, firmwareList] = await Promise.all([
      api<Device[]>('/devices'),
      api<Job[]>('/jobs'),
      api<Firmware[]>('/firmware')
    ]);
    devices.value = deviceList;
    jobs.value = jobList;
    firmware.value = firmwareList;
    if (!devices.value.some((device) => device.id === form.deviceId)) {
      form.deviceId = devices.value[0]?.id ?? '';
    }
    if (!deployableFirmware.value.some((entry) => entry.id === form.firmwareId)) {
      form.firmwareId = deployableFirmware.value[0]?.id ?? '';
    }
    lastLoadedAt.value = new Date();
  } catch (error) {
    pageError.value = error instanceof Error ? error.message : 'Nie udało się pobrać jobów.';
  } finally {
    if (showProgress) isLoading.value = false;
  }
}

async function createJob() {
  if (createValidation.value.length) return;
  createPending.value = true;
  message.value = '';
  errorMessage.value = '';
  try {
    const payload =
      form.type === 'FIRMWARE_UPDATE'
        ? { deviceId: form.deviceId, type: form.type, firmwareId: form.firmwareId }
        : { deviceId: form.deviceId, type: form.type, s3Key: form.s3Key || undefined };
    const created = await api<Job>('/jobs', { method: 'POST', body: JSON.stringify(payload) });
    message.value = created.awsJobId
      ? `Utworzono AWS IoT Job ${created.awsJobId}.`
      : 'Job został utworzony.';
    await load();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : 'Nie udało się utworzyć joba.';
  } finally {
    createPending.value = false;
  }
}

async function retry(id: string) {
  actionJobId.value = id;
  message.value = '';
  errorMessage.value = '';
  try {
    await api(`/jobs/${id}/retry`, { method: 'POST' });
    message.value = 'Operacja została skierowana do ponowienia.';
    await load();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : 'Nie udało się ponowić joba.';
  } finally {
    actionJobId.value = '';
  }
}

async function refresh(id: string) {
  actionJobId.value = id;
  message.value = '';
  errorMessage.value = '';
  try {
    await api(`/jobs/${id}/refresh`, { method: 'POST' });
    message.value = 'Status pobrano bezpośrednio z AWS IoT Jobs.';
    await load();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : 'Nie udało się odświeżyć joba.';
  } finally {
    actionJobId.value = '';
  }
}

async function cancelJob(job: Job) {
  if (!window.confirm(`Anulować job ${job.awsJobId ?? shortId(job.id)}?`)) return;
  actionJobId.value = job.id;
  message.value = '';
  errorMessage.value = '';
  try {
    await api(`/jobs/${job.id}/cancel`, { method: 'POST' });
    message.value =
      'Żądanie anulowania przyjęto. Stan CANCELED pojawi się po potwierdzeniu AWS lub STM32.';
    await load();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : 'Nie udało się anulować joba.';
  } finally {
    actionJobId.value = '';
  }
}

async function exportJobs() {
  try {
    await downloadApi('/exports?resource=jobs&format=csv');
  } catch (error) {
    pageError.value = error instanceof Error ? error.message : 'Nie udało się wyeksportować jobów.';
  }
}

function resetFilters() {
  searchQuery.value = '';
  statusFilter.value = 'ALL';
  typeFilter.value = 'ALL';
}

function deviceName(id: string) {
  return devices.value.find((device) => device.id === id)?.name ?? id;
}

function jobTypeInfo(type: JobType) {
  return jobTypes.find((entry) => entry.value === type) ?? jobTypes[1]!;
}

function jobStatusLabel(status: string) {
  const labels: Record<string, string> = {
    QUEUED: 'W kolejce',
    CANCEL_REQUESTED: 'Anulowanie…',
    DOWNLOADING: 'Pobieranie',
    INSTALLING: 'Instalacja',
    TRIAL: 'Tryb próbny',
    IN_PROGRESS: 'W toku',
    SUCCEEDED: 'Zakończony',
    FAILED: 'Błąd',
    RETRYING: 'Ponawianie',
    ROLLED_BACK: 'Rollback',
    REJECTED: 'Odrzucony',
    CANCELED: 'Anulowany',
    TIMED_OUT: 'Przekroczono czas'
  };
  return labels[status.toUpperCase()] ?? status;
}

function statusTone(status: string) {
  const normalized = status.toUpperCase();
  if (normalized === 'SUCCEEDED') return 'is-success';
  if (attentionStatuses.includes(normalized)) return 'is-error';
  if (['DOWNLOADING', 'INSTALLING', 'TRIAL', 'IN_PROGRESS'].includes(normalized))
    return 'is-active';
  if (normalized === 'RETRYING') return 'is-warning';
  return 'is-neutral';
}

function phaseLabel(phase?: string) {
  return phase ? jobStatusLabel(phase.replaceAll('-', '_')) : '—';
}

function integrityLabel(status: string) {
  const labels: Record<string, string> = {
    PENDING: 'Oczekuje',
    VALID: 'Potwierdzona',
    INVALID: 'Nieprawidłowa'
  };
  return labels[status.toUpperCase()] ?? status;
}

function safeProgress(value: number) {
  return Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
}

function shortId(value: string) {
  return value.length > 16 ? `${value.slice(0, 8)}…${value.slice(-5)}` : value;
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('pl-PL', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value));
}

watch(
  () => form.type,
  (type) => {
    message.value = '';
    errorMessage.value = '';
    if (type === 'FIRMWARE_UPDATE' && !form.firmwareId) {
      form.firmwareId = deployableFirmware.value[0]?.id ?? '';
    }
  }
);

watch(
  () => form.deviceId,
  () => {
    if (!deployableFirmware.value.some((entry) => entry.id === form.firmwareId)) {
      form.firmwareId = deployableFirmware.value[0]?.id ?? '';
    }
  }
);

onMounted(() => load(true));
useRealtimeRefresh(['iot.job.result', 'iot.status'], () => load(false));
</script>

<style src="../jobs.css"></style>
