<template>
  <section class="provisioning-page" :class="{ 'is-loading': isLoading }">
    <header class="provisioning-overview">
      <div class="provisioning-overview-copy">
        <div class="provisioning-overview-meta">
          <span class="provisioning-fleet-chip"><span /> Fleet Provisioning by claim</span>
          <span>{{ lastUpdateLabel }}</span>
        </div>
        <p class="eyebrow">Tożsamość urządzenia</p>
        <h2>Rejestracja urządzeń</h2>
        <p>
          STM32 samodzielnie rejestruje się w AWS przy pierwszym uruchomieniu, otrzymuje własny
          certyfikat i przechodzi do normalnej pracy bez przekazywania klucza prywatnego do
          aplikacji.
        </p>
        <button class="primary-button" type="button" :disabled="isLoading" @click="load(true)">
          <i :class="isLoading ? 'pi pi-spin pi-spinner' : 'pi pi-refresh'" />
          {{ isLoading ? 'Pobieranie…' : 'Odśwież stan' }}
        </button>
      </div>

      <div class="provisioning-overview-stats" aria-label="Podsumowanie provisioningu">
        <div>
          <span>Urządzenia</span>
          <strong>{{ devices.length }}</strong>
          <small>w rejestrze aplikacji</small>
        </div>
        <div>
          <span>Gotowe</span>
          <strong>{{ provisionedCount }}</strong>
          <small>z unikalną tożsamością</small>
        </div>
        <div>
          <span>W toku</span>
          <strong>{{ pendingCount }}</strong>
          <small>oczekuje na zakończenie</small>
        </div>
        <div>
          <span>Aktywne tokeny</span>
          <strong>{{ activeTokenCount }}</strong>
          <small>kontrolowany tryb serwisowy</small>
        </div>
      </div>
    </header>

    <div v-if="pageError" class="provisioning-alert" role="alert">
      <div>
        <i class="pi pi-exclamation-triangle" />
        <span>{{ pageError }}</span>
      </div>
      <button class="secondary-button compact-button" type="button" @click="load()">
        Spróbuj ponownie
      </button>
    </div>

    <section class="panel provisioning-flow-panel" aria-labelledby="provisioning-flow-title">
      <div class="provisioning-section-heading">
        <div>
          <p class="eyebrow">Ścieżka główna</p>
          <h2 id="provisioning-flow-title">Automatyczny Fleet Provisioning</h2>
          <p>Proces wykonywany przez firmware przy pierwszym bezpiecznym połączeniu z AWS IoT.</p>
        </div>
        <span class="provisioning-mode-chip"><span /> Automatyczny</span>
      </div>

      <div class="provisioning-flow">
        <article v-for="(step, index) in fleetSteps" :key="step.title">
          <span class="provisioning-flow-number">0{{ index + 1 }}</span>
          <span class="provisioning-flow-icon"><i :class="step.icon" /></span>
          <div>
            <small>{{ step.label }}</small>
            <strong>{{ step.title }}</strong>
            <p>{{ step.description }}</p>
          </div>
          <i v-if="index < fleetSteps.length - 1" class="pi pi-arrow-right flow-arrow" />
        </article>
      </div>

      <div class="provisioning-security-grid" aria-label="Zabezpieczenia provisioningu">
        <div v-for="control in securityControls" :key="control.title">
          <span><i :class="control.icon" /></span>
          <div>
            <strong>{{ control.title }}</strong>
            <small>{{ control.description }}</small>
          </div>
        </div>
      </div>
    </section>

    <div class="provisioning-service-grid">
      <section class="panel provisioning-service-panel" aria-labelledby="token-title">
        <header class="provisioning-card-heading">
          <span><i class="pi pi-key" /></span>
          <div>
            <p class="eyebrow">Tryb awaryjny</p>
            <h2 id="token-title">Token aktywacyjny</h2>
            <p>Jednorazowa ścieżka serwisowa, gdy automatyczny bootstrap nie jest dostępny.</p>
          </div>
          <span class="provisioning-service-chip">Serwisowy</span>
        </header>

        <div class="provisioning-form-grid">
          <label class="field">
            <span>Urządzenie</span>
            <span class="provisioning-input-wrap">
              <i class="pi pi-microchip" />
              <AppSelect v-model="tokenForm.deviceId" menu-label="Urządzenia">
                <option v-for="device in devices" :key="device.id" :value="device.id">
                  {{ device.name }}
                </option>
              </AppSelect>
            </span>
          </label>

          <label class="field">
            <span>Ważność tokena</span>
            <span class="provisioning-input-wrap">
              <i class="pi pi-clock" />
              <input
                v-model.number="tokenForm.expiresInMinutes"
                type="number"
                min="5"
                max="60"
                inputmode="numeric"
              />
              <small>min</small>
            </span>
            <small>Dozwolony zakres: 5–60 minut.</small>
          </label>
        </div>

        <div v-if="tokenValidation.length" class="provisioning-validation" role="alert">
          <i class="pi pi-exclamation-circle" />
          <span>{{ tokenValidation[0] }}</span>
        </div>

        <div v-if="createdToken" class="provisioning-token-result" role="status">
          <div>
            <span><i class="pi pi-shield" /></span>
            <div>
              <small>Token utworzony — widoczny tylko teraz</small>
              <strong>{{ createdToken.token }}</strong>
            </div>
          </div>
          <p>
            Po odświeżeniu aplikacja zachowa wyłącznie skróconą końcówkę. Przekaż token wyłącznie
            uprawnionemu serwisantowi.
          </p>
        </div>

        <footer class="provisioning-card-footer">
          <p><i class="pi pi-info-circle" /> Wygenerowanie nowego tokena unieważnia poprzedni.</p>
          <button
            class="primary-button"
            type="button"
            :disabled="requestPending || tokenValidation.length > 0 || devices.length === 0"
            @click="createToken"
          >
            <i :class="requestPending ? 'pi pi-spin pi-spinner' : 'pi pi-key'" />
            {{ requestPending ? 'Generowanie…' : 'Wygeneruj token' }}
          </button>
        </footer>
      </section>

      <section class="panel provisioning-activation-panel" aria-labelledby="activation-title">
        <header class="provisioning-card-heading">
          <span><i class="pi pi-link" /></span>
          <div>
            <p class="eyebrow">Kontrolowane powiązanie</p>
            <h2 id="activation-title">Aktywacja serwisowa</h2>
            <p>Potwierdź token, numer seryjny i sprzętowy UID przed wysłaniem komendy.</p>
          </div>
        </header>

        <div class="provisioning-identity-card">
          <span><i class="pi pi-microchip" /></span>
          <div>
            <small>Wybrane urządzenie</small>
            <strong>{{ selectedDevice?.name ?? 'Brak urządzenia' }}</strong>
            <p>
              {{ selectedDevice?.serialNumber ?? '—' }} · UID:
              {{ selectedDevice?.hardwareUid ?? 'oczekiwanie na status STM32' }}
            </p>
          </div>
          <span
            :class="['provisioning-status-chip', statusTone(selectedDevice?.provisioningStatus)]"
          >
            {{ provisioningStatusLabel(selectedDevice?.provisioningStatus) }}
          </span>
        </div>

        <div class="provisioning-activation-fields">
          <label class="field">
            <span>Token</span>
            <span class="provisioning-input-wrap">
              <i class="pi pi-key" />
              <input v-model.trim="activation.token" autocomplete="off" maxlength="64" />
            </span>
          </label>
          <label class="field">
            <span>Numer seryjny</span>
            <span class="provisioning-input-wrap">
              <i class="pi pi-tag" />
              <input v-model.trim="activation.serialNumber" maxlength="64" />
            </span>
          </label>
          <label class="field">
            <span>UID sprzętowy STM32</span>
            <span class="provisioning-input-wrap">
              <i class="pi pi-fingerprint" />
              <input
                v-model.trim="activation.hardwareUid"
                maxlength="24"
                placeholder="24 znaki szesnastkowe"
                spellcheck="false"
              />
            </span>
          </label>
        </div>

        <div v-if="activationValidation.length" class="provisioning-validation" role="alert">
          <i class="pi pi-exclamation-circle" />
          <div>
            <strong>Uzupełnij poprawnie dane:</strong>
            <ul>
              <li v-for="message in activationValidation" :key="message">
                {{ message }}
              </li>
            </ul>
          </div>
        </div>

        <div v-if="requestError" class="provisioning-feedback is-error" role="alert">
          <i class="pi pi-times-circle" />
          <span>{{ requestError }}</span>
        </div>
        <div v-if="activationResult" class="provisioning-feedback is-success" role="status">
          <i class="pi pi-check-circle" />
          <span>
            Komenda {{ activationResult.commandId }} została utworzona. Stan:
            {{ provisioningStatusLabel(activationResult.provisioningStatus) }}.
          </span>
        </div>

        <footer class="provisioning-card-footer">
          <p><i class="pi pi-lock" /> Limit: 5 prób tokena oraz kontrola częstotliwości żądań.</p>
          <button
            class="primary-button"
            type="button"
            :disabled="requestPending || activationValidation.length > 0"
            @click="activate"
          >
            <i :class="requestPending ? 'pi pi-spin pi-spinner' : 'pi pi-check-circle'" />
            {{ requestPending ? 'Aktywowanie…' : 'Aktywuj urządzenie' }}
          </button>
        </footer>
      </section>
    </div>

    <section class="panel provisioning-history-panel" aria-labelledby="token-history-title">
      <div class="provisioning-section-heading">
        <div>
          <p class="eyebrow">Ślad audytowy</p>
          <h2 id="token-history-title">Historia tokenów serwisowych</h2>
          <p>Rejestr ważności, wykorzystania oraz nieudanych prób aktywacji.</p>
        </div>
        <span class="provisioning-history-count">{{ tokens.length }} rekordów</span>
      </div>

      <div v-if="tokens.length" class="provisioning-token-table" role="table">
        <div class="provisioning-token-row is-header" role="row">
          <span role="columnheader">Token</span>
          <span role="columnheader">Urządzenie</span>
          <span role="columnheader">Ważność</span>
          <span role="columnheader">Próby</span>
          <span role="columnheader">Stan</span>
        </div>
        <article v-for="token in tokens" :key="token.id" class="provisioning-token-row" role="row">
          <strong role="cell"><i class="pi pi-key" /> {{ token.tokenHint }}</strong>
          <span role="cell" data-label="Urządzenie">{{ deviceName(token.deviceId) }}</span>
          <span role="cell" data-label="Ważność">{{ formatDateTime(token.expiresAt) }}</span>
          <span role="cell" data-label="Próby">{{ token.attempts }}/{{ token.maxAttempts }}</span>
          <span role="cell" data-label="Stan">
            <span :class="['provisioning-status-chip', tokenState(token).tone]">
              {{ tokenState(token).label }}
            </span>
          </span>
        </article>
      </div>

      <div v-else class="provisioning-empty-state">
        <span><i class="pi pi-shield" /></span>
        <h3>Brak tokenów serwisowych</h3>
        <p>To prawidłowy stan, jeśli wszystkie urządzenia używają automatycznego provisioningu.</p>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import AppSelect from '../components/AppSelect.vue';
import { api } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';

interface Device {
  id: string;
  deviceId: string;
  name: string;
  serialNumber: string;
  hardwareUid: string | null;
  provisioningStatus: string;
}

interface ProvisioningToken {
  id: string;
  deviceId: string;
  tokenHint: string;
  expiresAt: string;
  maxAttempts: number;
  attempts: number;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  consumedAt: string | null;
  createdByUserId: string;
  createdAt: string;
}

interface CreatedProvisioningToken extends ProvisioningToken {
  token: string;
}

interface ActivationResult {
  deviceId: string;
  hardwareUid: string;
  awsThingName: string | null;
  provisioningStatus: string;
  commandId: string;
  commandStatus: string;
  sentToAws: boolean;
  topic: string;
}

const fleetSteps = [
  {
    label: 'First boot',
    title: 'Identyfikacja sprzętu',
    description: 'Firmware odczytuje unikalny UID mikrokontrolera.',
    icon: 'pi pi-power-off'
  },
  {
    label: 'Secure bootstrap',
    title: 'Połączenie claim',
    description: 'Urządzenie zestawia wzajemnie uwierzytelnione TLS.',
    icon: 'pi pi-shield'
  },
  {
    label: 'AWS IoT',
    title: 'RegisterThing',
    description: 'AWS sprawdza UID i tworzy kontrolowaną tożsamość Thing.',
    icon: 'pi pi-cloud'
  },
  {
    label: 'Gotowość',
    title: 'Unikalny certyfikat',
    description: 'Poświadczenia są zapisane atomowo i używane przy kolejnych startach.',
    icon: 'pi pi-verified'
  }
];

const securityControls = [
  {
    title: 'mTLS',
    description: 'Weryfikacja serwera i urządzenia',
    icon: 'pi pi-lock'
  },
  {
    title: 'Kontrola UID',
    description: 'Lista dozwolonych urządzeń',
    icon: 'pi pi-fingerprint'
  },
  {
    title: 'Rate limit',
    description: '10 żądań aktywacji na minutę',
    icon: 'pi pi-gauge'
  },
  {
    title: 'Limit prób',
    description: 'Maksymalnie 5 prób tokena',
    icon: 'pi pi-ban'
  }
];

const devices = ref<Device[]>([]);
const tokens = ref<ProvisioningToken[]>([]);
const createdToken = ref<CreatedProvisioningToken | null>(null);
const activationResult = ref<ActivationResult | null>(null);
const requestPending = ref(false);
const isLoading = ref(false);
const pageError = ref('');
const requestError = ref('');
const lastLoadedAt = ref<Date | null>(null);
const tokenForm = reactive({ deviceId: '', expiresInMinutes: 60 });
const activation = reactive({ token: '', serialNumber: '', hardwareUid: '' });

const selectedDevice = computed(() =>
  devices.value.find((device) => device.id === tokenForm.deviceId)
);
const provisionedCount = computed(
  () =>
    devices.value.filter((device) => device.provisioningStatus.toUpperCase() === 'PROVISIONED')
      .length
);
const pendingCount = computed(
  () =>
    devices.value.filter((device) =>
      ['TOKEN_ISSUED', 'IN_PROGRESS'].includes(device.provisioningStatus.toUpperCase())
    ).length
);
const activeTokenCount = computed(
  () => tokens.value.filter((token) => tokenState(token).key === 'active').length
);
const lastUpdateLabel = computed(() =>
  lastLoadedAt.value
    ? `Stan ${new Intl.DateTimeFormat('pl-PL', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      }).format(lastLoadedAt.value)}`
    : 'Oczekiwanie na dane'
);
const tokenValidation = computed(() => {
  const errors: string[] = [];
  if (!tokenForm.deviceId) errors.push('Wybierz urządzenie.');
  if (
    !Number.isInteger(tokenForm.expiresInMinutes) ||
    tokenForm.expiresInMinutes < 5 ||
    tokenForm.expiresInMinutes > 60
  ) {
    errors.push('Ważność tokena musi wynosić od 5 do 60 minut.');
  }
  return errors;
});
const activationValidation = computed(() => {
  const errors: string[] = [];
  const normalizedToken = activation.token.trim();
  const normalizedSerial = activation.serialNumber.trim();
  const normalizedUid = activation.hardwareUid.trim();
  if (normalizedToken.length < 8 || normalizedToken.length > 64) {
    errors.push('Token musi mieć od 8 do 64 znaków.');
  }
  if (normalizedSerial.length < 3 || normalizedSerial.length > 64) {
    errors.push('Numer seryjny musi mieć od 3 do 64 znaków.');
  }
  if (!/^[0-9A-Fa-f]{24}$/.test(normalizedUid)) {
    errors.push('UID musi składać się dokładnie z 24 znaków szesnastkowych.');
  }
  return errors;
});

async function load(showProgress = false) {
  if (showProgress) isLoading.value = true;
  pageError.value = '';
  try {
    const [loadedDevices, loadedTokens] = await Promise.all([
      api<Device[]>('/devices'),
      api<ProvisioningToken[]>('/provisioning')
    ]);
    devices.value = loadedDevices;
    tokens.value = loadedTokens;
    if (!devices.value.some((device) => device.id === tokenForm.deviceId)) {
      tokenForm.deviceId = devices.value[0]?.id ?? '';
    }
    lastLoadedAt.value = new Date();
  } catch (error) {
    pageError.value =
      error instanceof Error ? error.message : 'Nie udało się pobrać stanu provisioningu.';
  } finally {
    if (showProgress) isLoading.value = false;
  }
}

async function createToken() {
  if (tokenValidation.value.length) return;
  requestPending.value = true;
  requestError.value = '';
  activationResult.value = null;
  try {
    createdToken.value = await api<CreatedProvisioningToken>('/provisioning/tokens', {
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
  if (activationValidation.value.length) return;
  requestPending.value = true;
  requestError.value = '';
  activationResult.value = null;
  try {
    activationResult.value = await api<ActivationResult>('/provisioning/activate', {
      method: 'POST',
      body: JSON.stringify({
        token: activation.token.trim(),
        serialNumber: activation.serialNumber.trim(),
        hardwareUid: activation.hardwareUid.trim().toUpperCase()
      })
    });
    createdToken.value = null;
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

function provisioningStatusLabel(status?: string) {
  const labels: Record<string, string> = {
    NOT_STARTED: 'Nie rozpoczęto',
    TOKEN_ISSUED: 'Token wydany',
    IN_PROGRESS: 'W toku',
    PROVISIONED: 'Gotowe',
    FAILED: 'Błąd'
  };
  return status ? (labels[status.toUpperCase()] ?? status) : 'Brak danych';
}

function statusTone(status?: string) {
  const normalized = status?.toUpperCase();
  if (normalized === 'PROVISIONED') return 'is-success';
  if (normalized === 'FAILED') return 'is-error';
  if (normalized === 'TOKEN_ISSUED' || normalized === 'IN_PROGRESS') return 'is-warning';
  return 'is-neutral';
}

function tokenState(token: ProvisioningToken) {
  if (token.consumedAt) return { key: 'consumed', label: 'Wykorzystany', tone: 'is-neutral' };
  if (token.attempts >= token.maxAttempts) {
    return { key: 'blocked', label: 'Zablokowany', tone: 'is-error' };
  }
  if (new Date(token.expiresAt).getTime() <= Date.now()) {
    return { key: 'expired', label: 'Wygasł', tone: 'is-neutral' };
  }
  if (token.nextAttemptAt && new Date(token.nextAttemptAt).getTime() > Date.now()) {
    return { key: 'cooldown', label: 'Odczekanie', tone: 'is-warning' };
  }
  return { key: 'active', label: 'Aktywny', tone: 'is-success' };
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('pl-PL', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value));
}

watch(selectedDevice, (device) => {
  if (!device) return;
  activation.serialNumber = device.serialNumber;
  activation.hardwareUid = device.hardwareUid ?? '';
  activationResult.value = null;
  requestError.value = '';
});

onMounted(() => load(true));
useRealtimeRefresh(['iot.status', 'iot.command.result'], () => load(false));
</script>

<style src="../provisioning.css"></style>
