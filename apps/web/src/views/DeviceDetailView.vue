<template>
  <section v-if="deviceLoading" class="panel detail-state" aria-live="polite">
    <i class="pi pi-spin pi-spinner" aria-hidden="true" />
    <div>
      <p class="eyebrow">Urządzenie</p>
      <h2>Ładowanie szczegółów</h2>
      <p class="muted">Pobieranie aktualnego stanu i uprawnień.</p>
    </div>
  </section>

  <section v-else-if="deviceLoadError" class="panel detail-state detail-error-state" role="alert">
    <i class="pi pi-lock" aria-hidden="true" />
    <div>
      <p class="eyebrow">Dostęp do urządzenia</p>
      <h2>Nie można otworzyć szczegółów</h2>
      <p>{{ deviceLoadError }}</p>
      <RouterLink class="primary-button" to="/devices">
        <i class="pi pi-arrow-left" aria-hidden="true" />
        Wróć do urządzeń
      </RouterLink>
    </div>
  </section>

  <section v-else-if="device" class="grid">
    <div class="device-card">
      <header>
        <div>
          <h2>{{ device.name }}</h2>
          <p class="muted">{{ device.serialNumber }} · {{ device.deviceId }}</p>
        </div>
        <div class="toolbar">
          <StatusBadge :label="device.status" />
          <StatusBadge :label="device.connectionStatus" />
        </div>
      </header>

      <div class="summary-grid">
        <article class="metric-card">
          <span class="muted">Firmware</span>
          <strong>{{ device.firmwareVersion }}</strong>
        </article>
        <article class="metric-card">
          <span class="muted">Konfiguracja</span>
          <strong>v{{ device.configurationVersion }}</strong>
        </article>
        <article class="metric-card">
          <span class="muted">AWS IoT</span>
          <strong>{{ device.awsIotConnected ? 'online' : 'offline' }}</strong>
        </article>
        <article class="metric-card">
          <span class="muted">Tryb interakcji</span>
          <strong>{{ device.debugMode.enabled ? 'aktywny' : 'normalny' }}</strong>
          <small v-if="device.debugMode.expiresAt" class="muted">
            do {{ new Date(device.debugMode.expiresAt).toLocaleString() }}
          </small>
        </article>
        <article class="metric-card">
          <span class="muted">Alarmy</span>
          <strong>{{ device.alarmsCount }}</strong>
        </article>
      </div>
    </div>

    <section v-if="device.capabilities" class="panel">
      <div class="panel-header">
        <div>
          <h2>Możliwości pomiarowe</h2>
          <p class="muted">
            Rejestr sterowników zgłoszony przez firmware ·
            {{ device.capabilities.metrics.length }} metryk
          </p>
        </div>
        <span class="metric-chip">registry v{{ device.capabilities.registryVersion }}</span>
      </div>
      <table class="data-table">
        <thead>
          <tr>
            <th>Slot</th>
            <th>Parametr</th>
            <th>Jednostka</th>
            <th>Magistrala</th>
            <th>Sterownik</th>
            <th>Stan</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="metric in device.capabilities.metrics" :key="metric.slot">
            <td>{{ metric.slot }}</td>
            <td>
              <strong>{{ metric.label }}</strong
              ><br /><small>{{ metric.id }}</small>
            </td>
            <td>{{ metric.unit }}</td>
            <td>{{ metric.bus }}</td>
            <td>{{ metric.driver }}</td>
            <td><StatusBadge :label="metric.state" /></td>
          </tr>
        </tbody>
      </table>
      <p v-if="device.capabilities.unsupportedDevices.length" class="error-box">
        Wykryto {{ device.capabilities.unsupportedDevices.length }} urządzeń bez zarejestrowanego
        sterownika. Firmware nie wykonuje na nich niebezpiecznych, zgadywanych odczytów.
      </p>
    </section>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h2>Aktualizacja OTA</h2>
          <p class="muted">Podpisany firmware, trial boot i automatyczny rollback.</p>
        </div>
        <RouterLink class="primary-button" to="/firmware">
          <i class="pi pi-upload" />
          Wybierz wydanie
        </RouterLink>
      </div>
      <div v-if="device.currentJob" class="job-row">
        <div class="job-row-header">
          <div>
            <strong>{{ device.currentJob.type }}</strong>
            <p class="muted">
              Firmware v{{ device.currentJob.firmwareVersion ?? '—' }} ·
              {{ device.currentJob.otaPhase ?? 'oczekiwanie' }}
            </p>
          </div>
          <StatusBadge :label="device.currentJob.status" />
        </div>
        <div class="job-progress">
          <span :style="{ width: `${device.currentJob.progressPercent}%` }" />
        </div>
      </div>
      <p v-else class="empty-state">Urządzenie nie ma aktywnej aktualizacji.</p>

      <div class="manual-rollback-card">
        <div>
          <strong>Ręczny powrót do poprzedniego obrazu</strong>
          <p class="muted">
            Bootloader uruchomi wyłącznie podpisany obraz zachowany w drugim slocie. Operacja jest
            dostępna, gdy polityka <code>allowRollback</code> jest włączona.
          </p>
        </div>
        <label class="device-decommission-confirm">
          <input v-model="rollbackConfirmed" type="checkbox" />
          <span>Potwierdzam kontrolowany restart i powrót do poprzedniej wersji firmware.</span>
        </label>
        <button
          class="secondary-button"
          type="button"
          :disabled="!canRollback || rollbackPending"
          @click="rollbackFirmware"
        >
          <i :class="rollbackPending ? 'pi pi-spin pi-spinner' : 'pi pi-history'" />
          {{ rollbackPending ? 'Planowanie…' : 'Uruchom rollback' }}
        </button>
        <p v-if="rollbackResult" class="metric-chip">{{ rollbackResult }}</p>
        <p v-if="rollbackError" class="error-box">{{ rollbackError }}</p>
      </div>

      <table v-if="device.recentJobs?.length" class="data-table">
        <thead>
          <tr>
            <th>Wersja</th>
            <th>Status</th>
            <th>Faza</th>
            <th>Utworzono</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="job in device.recentJobs" :key="job.id">
            <td>{{ job.firmwareVersion ?? '—' }}</td>
            <td><StatusBadge :label="job.status" /></td>
            <td>{{ job.otaPhase ?? '—' }}</td>
            <td>{{ new Date(job.createdAt).toLocaleString() }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h2>Komenda testowa STM32</h2>
          <p class="muted">Publikacja na topic MQTT urządzenia: <strong>cmd</strong>.</p>
        </div>
        <div class="toolbar">
          <button
            class="secondary-button"
            type="button"
            :disabled="commandSending || !canSendDeviceCommands"
            @click="sendLedCommand(false)"
          >
            <i class="pi pi-power-off" />
            LED off
          </button>
          <button
            class="primary-button"
            type="button"
            :disabled="commandSending || !canSendDeviceCommands"
            @click="sendLedCommand(true)"
          >
            <i class="pi pi-bolt" />
            LED on
          </button>
        </div>
      </div>
      <p v-if="device && !canSendDeviceCommands" class="error-box">
        Urządzenie jest offline. Komendy zostaną odblokowane po odebraniu świeżego statusu MQTT.
      </p>
      <p v-if="commandResult" class="metric-chip">
        {{ commandResult }}
      </p>
      <p v-if="commandError" class="error-box">{{ commandError }}</p>

      <div class="form-grid">
        <label>
          Czas pełnej interakcji (30–1800 s)
          <input
            v-model.number="interactionDurationSeconds"
            type="number"
            min="30"
            max="1800"
            step="1"
            :disabled="commandSending || !canSendDeviceCommands"
          />
        </label>
      </div>
      <div class="toolbar">
        <button
          class="primary-button"
          type="button"
          :disabled="commandSending || !canSendDeviceCommands"
          @click="startInteractionMode"
        >
          <i class="pi pi-play" />
          Uruchom tryb interakcji
        </button>
        <button
          class="secondary-button"
          type="button"
          :disabled="commandSending || !canSendDeviceCommands"
          @click="stopInteractionMode"
        >
          <i class="pi pi-stop" />
          Zakończ
        </button>
        <button
          class="secondary-button"
          type="button"
          :disabled="commandSending || !canSendDeviceCommands"
          @click="refreshInteractionStatus"
        >
          <i class="pi pi-refresh" />
          Pobierz stan
        </button>
      </div>
      <p class="muted">
        W tym trybie STM32 wysyła telemetrię maksymalnie co 5 s i diagnostykę co 10 s. Po upływie
        czasu automatycznie wraca do trybu normalnego.
      </p>

      <table v-if="device.recentCommands?.length" class="data-table">
        <thead>
          <tr>
            <th>Command ID</th>
            <th>Typ</th>
            <th>Status</th>
            <th>Wynik</th>
            <th>Czas wykonania</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="command in device.recentCommands" :key="command.id">
            <td>{{ command.commandId }}</td>
            <td>{{ command.type }}</td>
            <td><StatusBadge :label="command.status" /></td>
            <td>{{ command.resultMessage ?? 'Oczekiwanie na STM32' }}</td>
            <td>{{ command.executedAt ? new Date(command.executedAt).toLocaleString() : '—' }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <div class="two-column">
      <section class="panel">
        <div class="panel-header">
          <h2>Najnowsza telemetria</h2>
          <RouterLink class="secondary-button" to="/telemetry">
            <i class="pi pi-chart-line" />
            Historia
          </RouterLink>
        </div>
        <table class="data-table">
          <thead>
            <tr>
              <th>Parametr</th>
              <th>Wartość</th>
              <th>Czas</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in device.latestTelemetry" :key="entry.id">
              <td>{{ entry.metric }}</td>
              <td>{{ entry.value }} {{ entry.unit }}</td>
              <td>{{ new Date(entry.recordedAt).toLocaleString() }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section class="panel">
        <div class="panel-header">
          <h2>Ostatnie zdarzenia</h2>
          <RouterLink class="secondary-button" to="/events">
            <i class="pi pi-bell" />
            Alarmy
          </RouterLink>
        </div>
        <table class="data-table">
          <tbody>
            <tr v-for="event in device.recentEvents" :key="event.id">
              <td><StatusBadge :label="event.severity" /></td>
              <td>{{ event.code }}</td>
              <td>{{ event.message }}</td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>

    <section class="panel device-access-panel">
      <div class="panel-header">
        <div>
          <p class="eyebrow">Kontrola dostępu</p>
          <h2>Użytkownicy i role</h2>
          <p class="muted">
            Właściciel zarządza dostępem, technik obsługuje serwis, operator steruje urządzeniem, a
            obserwator ma dostęp tylko do odczytu.
          </p>
        </div>
        <StatusBadge :label="device.ownershipStatus" />
      </div>

      <form
        v-if="device.canManageAssignments"
        class="device-access-form"
        @submit.prevent="grantAccess"
      >
        <label>
          E-mail istniejącego konta
          <input
            v-model.trim="assignmentEmail"
            type="email"
            autocomplete="off"
            placeholder="uzytkownik@example.com"
            required
          />
        </label>
        <label>
          Rola
          <select v-model="assignmentRole">
            <option v-for="role in accessRoles" :key="role" :value="role">
              {{ accessRoleLabel(role) }}
            </option>
          </select>
        </label>
        <button class="primary-button" type="submit" :disabled="assignmentPending">
          <i class="pi pi-user-plus" />
          {{ assignmentPending ? 'Zapisywanie…' : 'Nadaj dostęp' }}
        </button>
      </form>

      <p v-if="assignmentResult" class="success-message">{{ assignmentResult }}</p>
      <p v-if="assignmentError" class="error-message">{{ assignmentError }}</p>

      <div v-if="device.assignments.length === 0" class="empty-access-state">
        <i class="pi pi-shield" />
        <div>
          <strong>Urządzenie oczekuje na właściciela</strong>
          <p>Własność zostanie nadana po aktywacji tokenem i potwierdzeniu komendy przez STM32.</p>
        </div>
      </div>

      <table v-else class="data-table device-access-table">
        <thead>
          <tr>
            <th>Konto</th>
            <th>Rola</th>
            <th>Od</th>
            <th v-if="device.canManageAssignments" aria-label="Działania"></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="assignment in device.assignments" :key="assignment.userId">
            <td>
              <strong>{{ assignment.userName }}</strong>
              <small>{{ assignment.userEmail }}</small>
            </td>
            <td>
              <select
                v-if="device.canManageAssignments"
                :value="assignment.role"
                :disabled="assignmentPendingUserId === assignment.userId"
                :aria-label="`Rola użytkownika ${assignment.userEmail}`"
                @change="changeAccessRole(assignment, $event)"
              >
                <option v-for="role in accessRoles" :key="role" :value="role">
                  {{ accessRoleLabel(role) }}
                </option>
              </select>
              <StatusBadge v-else :label="assignment.role" />
            </td>
            <td>{{ new Date(assignment.createdAt).toLocaleString() }}</td>
            <td v-if="device.canManageAssignments">
              <button
                class="secondary-button compact-button"
                type="button"
                :disabled="assignmentPendingUserId === assignment.userId"
                @click="revokeAccess(assignment)"
              >
                <i class="pi pi-user-minus" /> Odbierz
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="panel device-decommission-panel">
      <div class="panel-header">
        <div>
          <p class="eyebrow">Cykl życia urządzenia</p>
          <h2>Wycofanie z eksploatacji</h2>
          <p class="muted">
            Dezaktywuje bieżący certyfikat i odłącza go od polityk oraz Thing. Dane historyczne i
            sam obiekt Thing pozostają dostępne do audytu.
          </p>
        </div>
        <StatusBadge :label="device.status === 'DECOMMISSIONED' ? 'DECOMMISSIONED' : 'AVAILABLE'" />
      </div>

      <div v-if="device.status === 'DECOMMISSIONED'" class="device-decommissioned-state">
        <i class="pi pi-lock" />
        <div>
          <strong>Urządzenie zostało wycofane</strong>
          <p>
            API nie przyjmuje dla niego komend ani opóźnionych statusów MQTT. Ponowna aktywacja
            wymaga osobnej, kontrolowanej procedury serwisowej.
          </p>
        </div>
      </div>

      <div v-if="device.status === 'DECOMMISSIONED'" class="device-recommission-card">
        <div>
          <strong>Ponowne dopuszczenie urządzenia</strong>
          <p class="muted">
            Włącza UID w allowliście i przygotowuje urządzenie do nowego automatycznego
            provisioningu. Wymaga wcześniejszego lokalnego resetu poświadczeń.
          </p>
        </div>
        <label>
          Powód ponownego uruchomienia
          <input v-model.trim="recommissionReason" maxlength="240" />
        </label>
        <label>
          Wpisz Device ID
          <input v-model.trim="recommissionDeviceId" :placeholder="device.deviceId" />
        </label>
        <button class="secondary-button" type="button" @click="createRecommissionChallenge">
          <i class="pi pi-key" /> Wygeneruj jednorazowy challenge
        </button>
        <label>
          Jednorazowy challenge
          <input v-model.trim="recommissionChallenge" placeholder="RCM-…" autocomplete="off" />
        </label>
        <p v-if="recommissionChallengeExpiresAt" class="muted">
          Kod jest ważny do
          {{ new Date(recommissionChallengeExpiresAt).toLocaleTimeString('pl-PL') }}.
        </p>
        <label class="device-decommission-confirm">
          <input v-model="recommissionResetConfirmed" type="checkbox" />
          <span>Potwierdzam, że lokalne unikalne poświadczenia zostały usunięte.</span>
        </label>
        <button
          class="primary-button"
          type="button"
          :disabled="!canRecommission || recommissionPending"
          @click="recommissionDevice"
        >
          <i :class="recommissionPending ? 'pi pi-spin pi-spinner' : 'pi pi-unlock'" />
          {{ recommissionPending ? 'Przywracanie…' : 'Dopuść do provisioningu' }}
        </button>
        <p v-if="recommissionError" class="error-box">{{ recommissionError }}</p>
      </div>

      <template v-else>
        <div class="device-decommission-identity">
          <div>
            <small>Device ID</small>
            <strong>{{ device.deviceId }}</strong>
          </div>
          <div>
            <small>Hardware UID</small>
            <strong>{{ device.hardwareUid ?? 'brak' }}</strong>
          </div>
          <div>
            <small>Aktywny certyfikat</small>
            <strong>{{ certificateHint(device.activeCertificateId) }}</strong>
          </div>
        </div>

        <div class="device-factory-reset">
          <div>
            <strong>Reset fabryczny i odzyskiwanie serwisowe</strong>
            <p class="muted">
              Usuwa lokalną konfigurację, zdarzenia i unikalne poświadczenia. Po restarcie
              urządzenie ponownie wykona automatyczny provisioning, jeśli jego UID nadal jest
              dozwolony.
            </p>
          </div>
          <label>
            Wpisz Device ID
            <input
              v-model.trim="factoryResetDeviceId"
              autocomplete="off"
              :placeholder="device.deviceId"
            />
          </label>
          <label class="device-decommission-confirm">
            <input v-model="factoryResetConfirmed" type="checkbox" />
            <span>Potwierdzam trwałe usunięcie lokalnych ustawień i poświadczeń.</span>
          </label>
          <p v-if="factoryResetError" class="error-box">{{ factoryResetError }}</p>
          <p v-if="factoryResetResult" class="metric-chip">{{ factoryResetResult }}</p>
          <button
            class="secondary-button"
            type="button"
            :disabled="!canFactoryReset || factoryResetPending"
            @click="factoryResetDevice"
          >
            <i :class="factoryResetPending ? 'pi pi-spin pi-spinner' : 'pi pi-refresh'" />
            {{ factoryResetPending ? 'Planowanie resetu…' : 'Przywróć ustawienia fabryczne' }}
          </button>
        </div>

        <div class="form-grid device-decommission-form">
          <label>
            Powód wycofania
            <textarea
              v-model.trim="decommissionReason"
              rows="3"
              maxlength="240"
              placeholder="Np. planowa wymiana urządzenia na linii produkcyjnej"
            />
          </label>
          <label>
            Wpisz Device ID, aby potwierdzić
            <input
              v-model.trim="decommissionDeviceId"
              autocomplete="off"
              :placeholder="device.deviceId"
            />
          </label>
        </div>

        <label class="device-decommission-confirm">
          <input v-model="decommissionConfirmed" type="checkbox" />
          <span>
            Rozumiem, że po tej operacji urządzenie utraci dostęp do AWS IoT i nie będzie można
            przywrócić go zwykłą zmianą statusu.
          </span>
        </label>

        <label
          v-if="device.connectionStatus !== 'ONLINE' || !device.awsIotConnected"
          class="device-decommission-confirm"
        >
          <input v-model="decommissionCloudOnly" type="checkbox" />
          <span>
            Tryb awaryjny cloud-only: wycofaj dostęp w AWS bez potwierdzenia lokalnego kasowania,
            ponieważ urządzenie jest offline.
          </span>
        </label>

        <p v-if="decommissionError" class="error-box">{{ decommissionError }}</p>
        <p v-if="decommissionResult" class="metric-chip">{{ decommissionResult }}</p>

        <div class="device-decommission-actions">
          <p class="muted">
            Wymagane: zgodny Device ID, UID, aktywny certyfikat oraz uprawnienie właściciela.
          </p>
          <button
            class="danger-button"
            type="button"
            :disabled="!canDecommission || decommissionPending"
            @click="decommissionDevice"
          >
            <i :class="decommissionPending ? 'pi pi-spin pi-spinner' : 'pi pi-ban'" />
            {{ decommissionPending ? 'Wycofywanie…' : 'Wycofaj urządzenie' }}
          </button>
        </div>
      </template>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import StatusBadge from '../components/StatusBadge.vue';
import { api } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';

const route = useRoute();
const device = ref<Record<string, any> | null>(null);
const deviceLoading = ref(true);
const deviceLoadError = ref('');
const commandSending = ref(false);
const commandResult = ref('');
const commandError = ref('');
const interactionDurationSeconds = ref(300);
const factoryResetDeviceId = ref('');
const factoryResetConfirmed = ref(false);
const factoryResetPending = ref(false);
const factoryResetError = ref('');
const factoryResetResult = ref('');
const decommissionReason = ref('');
const decommissionDeviceId = ref('');
const decommissionConfirmed = ref(false);
const decommissionPending = ref(false);
const decommissionError = ref('');
const decommissionResult = ref('');
const decommissionCloudOnly = ref(false);
const rollbackConfirmed = ref(false);
const rollbackPending = ref(false);
const rollbackResult = ref('');
const rollbackError = ref('');
const recommissionReason = ref('');
const recommissionDeviceId = ref('');
const recommissionResetConfirmed = ref(false);
const recommissionPending = ref(false);
const recommissionError = ref('');
const recommissionChallenge = ref('');
const recommissionChallengeExpiresAt = ref('');
const accessRoles = ['OWNER', 'TECHNICIAN', 'OPERATOR', 'VIEWER'] as const;
const assignmentEmail = ref('');
const assignmentRole = ref<(typeof accessRoles)[number]>('VIEWER');
const assignmentPending = ref(false);
const assignmentPendingUserId = ref('');
const assignmentResult = ref('');
const assignmentError = ref('');
const canSendDeviceCommands = computed(() => {
  const current = device.value;
  return Boolean(
    current?.status === 'ACTIVE' && current.connectionStatus === 'ONLINE' && current.awsIotConnected
  );
});
const canRollback = computed(() => {
  const current = device.value;
  return Boolean(
    current?.hardwareUid &&
    current.configuration?.desired?.firmware?.allowRollback &&
    current.connectionStatus === 'ONLINE' &&
    current.awsIotConnected &&
    !current.currentJobId &&
    rollbackConfirmed.value
  );
});
const canRecommission = computed(() => {
  const current = device.value;
  return Boolean(
    current?.status === 'DECOMMISSIONED' &&
    current.hardwareUid &&
    recommissionDeviceId.value === current.deviceId &&
    recommissionReason.value.trim().length >= 5 &&
    recommissionResetConfirmed.value &&
    recommissionChallenge.value.startsWith('RCM-')
  );
});
const canFactoryReset = computed(() => {
  const current = device.value;
  return Boolean(
    current?.hardwareUid &&
    factoryResetDeviceId.value === current.deviceId &&
    factoryResetConfirmed.value &&
    current.connectionStatus === 'ONLINE' &&
    current.awsIotConnected
  );
});
const canDecommission = computed(() => {
  const current = device.value;
  const cloudOnlyRequired = current?.connectionStatus !== 'ONLINE' || !current?.awsIotConnected;
  return Boolean(
    current?.hardwareUid &&
    current.activeCertificateId &&
    decommissionReason.value.trim().length >= 5 &&
    decommissionDeviceId.value === current.deviceId &&
    decommissionConfirmed.value &&
    (!cloudOnlyRequired || decommissionCloudOnly.value)
  );
});

async function loadDevice() {
  device.value = await api<Record<string, any>>(`/devices/${route.params.id}`);
}

async function refreshDevice() {
  try {
    deviceLoadError.value = '';
    await loadDevice();
  } catch (error) {
    device.value = null;
    deviceLoadError.value =
      error instanceof Error ? error.message : 'Nie udało się pobrać szczegółów urządzenia.';
  } finally {
    deviceLoading.value = false;
  }
}

function accessRoleLabel(role: string) {
  return (
    {
      OWNER: 'Właściciel',
      TECHNICIAN: 'Technik',
      OPERATOR: 'Operator',
      VIEWER: 'Obserwator'
    }[role] ?? role
  );
}

async function grantAccess() {
  if (!assignmentEmail.value) return;
  assignmentPending.value = true;
  assignmentResult.value = '';
  assignmentError.value = '';
  try {
    await api(`/devices/${route.params.id}/assignments`, {
      method: 'POST',
      body: JSON.stringify({
        userEmail: assignmentEmail.value,
        role: assignmentRole.value
      })
    });
    assignmentResult.value = `Nadano rolę ${accessRoleLabel(assignmentRole.value)} kontu ${assignmentEmail.value}.`;
    assignmentEmail.value = '';
    assignmentRole.value = 'VIEWER';
    await loadDevice();
  } catch (error) {
    assignmentError.value = error instanceof Error ? error.message : 'Nie udało się nadać dostępu.';
  } finally {
    assignmentPending.value = false;
  }
}

async function changeAccessRole(assignment: Record<string, any>, event: Event) {
  const role = (event.target as HTMLSelectElement).value;
  assignmentPendingUserId.value = assignment.userId;
  assignmentResult.value = '';
  assignmentError.value = '';
  try {
    await api(`/devices/${route.params.id}/assignments`, {
      method: 'POST',
      body: JSON.stringify({ userEmail: assignment.userEmail, role })
    });
    assignmentResult.value = `Zmieniono rolę konta ${assignment.userEmail}.`;
  } catch (error) {
    assignmentError.value = error instanceof Error ? error.message : 'Nie udało się zmienić roli.';
  } finally {
    assignmentPendingUserId.value = '';
    await loadDevice();
  }
}

async function revokeAccess(assignment: Record<string, any>) {
  assignmentPendingUserId.value = assignment.userId;
  assignmentResult.value = '';
  assignmentError.value = '';
  try {
    await api(`/devices/${route.params.id}/assignments/${assignment.userId}`, {
      method: 'DELETE'
    });
    assignmentResult.value = `Odebrano dostęp kontu ${assignment.userEmail}.`;
  } catch (error) {
    assignmentError.value =
      error instanceof Error ? error.message : 'Nie udało się odebrać dostępu.';
  } finally {
    assignmentPendingUserId.value = '';
    await loadDevice();
  }
}

onMounted(refreshDevice);
useRealtimeRefresh(
  [
    'iot.status',
    'iot.telemetry',
    'iot.capabilities',
    'iot.alert',
    'iot.diagnostic',
    'iot.command.result',
    'iot.config.reported'
  ],
  refreshDevice
);

async function sendLedCommand(value: boolean) {
  await sendDeviceCommand('set_led', value);
}

async function startInteractionMode() {
  await sendDeviceCommand('interaction.start', {
    durationSeconds: interactionDurationSeconds.value
  });
}

async function stopInteractionMode() {
  await sendDeviceCommand('interaction.stop', true);
}

async function refreshInteractionStatus() {
  await sendDeviceCommand('interaction.status', true);
}

async function rollbackFirmware() {
  const current = device.value;
  if (!current || !canRollback.value) return;
  rollbackPending.value = true;
  rollbackResult.value = '';
  rollbackError.value = '';
  try {
    const result = await api<Record<string, any>>(`/devices/${route.params.id}/commands`, {
      method: 'POST',
      body: JSON.stringify({
        type: 'firmware.rollback',
        value: { confirm: true, hardwareUid: current.hardwareUid }
      })
    });
    rollbackResult.value = `Wysłano ${result.commandId}. STM32 zweryfikuje poprzedni slot i uruchomi bootloader.`;
    rollbackConfirmed.value = false;
  } catch (error) {
    rollbackError.value =
      error instanceof Error ? error.message : 'Nie udało się zaplanować rollbacku.';
  } finally {
    rollbackPending.value = false;
  }
}

async function sendDeviceCommand(type: string, value: unknown) {
  commandSending.value = true;
  commandResult.value = '';
  commandError.value = '';

  try {
    const result = await api<Record<string, any>>(`/devices/${route.params.id}/commands`, {
      method: 'POST',
      body: JSON.stringify({
        type,
        value
      })
    });
    commandResult.value = result.sentToAws
      ? `Wysłano ${result.commandId} na ${result.topic}.`
      : `Zapisano ${result.commandId}, ale AWS_IOT_ENDPOINT nie jest ustawiony.`;
  } catch (error) {
    commandError.value = error instanceof Error ? error.message : 'Nie udało się wysłać komendy.';
  } finally {
    commandSending.value = false;
  }
}

async function factoryResetDevice() {
  const current = device.value;
  if (!current || !canFactoryReset.value) return;
  factoryResetPending.value = true;
  factoryResetError.value = '';
  factoryResetResult.value = '';
  try {
    const result = await api<Record<string, any>>(`/devices/${route.params.id}/commands`, {
      method: 'POST',
      body: JSON.stringify({
        type: 'lifecycle.factory_reset',
        value: { confirm: true, hardwareUid: current.hardwareUid }
      })
    });
    factoryResetResult.value = `Wysłano ${result.commandId}. STM32 potwierdzi operację i uruchomi się ponownie.`;
    factoryResetConfirmed.value = false;
    factoryResetDeviceId.value = '';
  } catch (error) {
    factoryResetError.value =
      error instanceof Error ? error.message : 'Nie udało się zaplanować resetu fabrycznego.';
  } finally {
    factoryResetPending.value = false;
  }
}

async function decommissionDevice() {
  const current = device.value;
  if (!current || !canDecommission.value) return;
  decommissionPending.value = true;
  decommissionError.value = '';
  decommissionResult.value = '';
  try {
    const result = await api<Record<string, any>>(`/devices/${route.params.id}/decommission`, {
      method: 'POST',
      body: JSON.stringify({
        confirm: true,
        deviceId: current.deviceId,
        hardwareUid: current.hardwareUid,
        activeCertificateId: current.activeCertificateId,
        reason: decommissionReason.value.trim(),
        forceCloudOnly: decommissionCloudOnly.value
      })
    });
    decommissionResult.value = `Urządzenie ${result.deviceId} zostało wycofane.`;
    decommissionConfirmed.value = false;
    decommissionCloudOnly.value = false;
    decommissionDeviceId.value = '';
    await loadDevice();
  } catch (error) {
    decommissionError.value =
      error instanceof Error ? error.message : 'Nie udało się wycofać urządzenia.';
  } finally {
    decommissionPending.value = false;
  }
}

async function recommissionDevice() {
  const current = device.value;
  if (!current || !canRecommission.value) return;
  recommissionPending.value = true;
  recommissionError.value = '';
  try {
    await api(`/devices/${route.params.id}/recommission`, {
      method: 'POST',
      body: JSON.stringify({
        confirm: true,
        deviceId: current.deviceId,
        hardwareUid: current.hardwareUid,
        localResetConfirmed: true,
        challenge: recommissionChallenge.value,
        reason: recommissionReason.value.trim()
      })
    });
    recommissionDeviceId.value = '';
    recommissionReason.value = '';
    recommissionResetConfirmed.value = false;
    recommissionChallenge.value = '';
    recommissionChallengeExpiresAt.value = '';
    await loadDevice();
  } catch (error) {
    recommissionError.value =
      error instanceof Error ? error.message : 'Nie udało się ponownie dopuścić urządzenia.';
  } finally {
    recommissionPending.value = false;
  }
}

async function createRecommissionChallenge() {
  const current = device.value;
  if (!current?.hardwareUid || recommissionDeviceId.value !== current.deviceId) {
    recommissionError.value = 'Najpierw wpisz poprawny Device ID.';
    return;
  }
  recommissionError.value = '';
  try {
    const result = await api<{ challenge: string; expiresAt: string }>(
      `/devices/${route.params.id}/recommission/challenge`,
      {
        method: 'POST',
        body: JSON.stringify({ deviceId: current.deviceId, hardwareUid: current.hardwareUid })
      }
    );
    recommissionChallenge.value = result.challenge;
    recommissionChallengeExpiresAt.value = result.expiresAt;
  } catch (error) {
    recommissionError.value =
      error instanceof Error ? error.message : 'Nie udało się utworzyć challenge.';
  }
}

function certificateHint(certificateId?: string | null) {
  return certificateId ? `•••• ${certificateId.slice(-12)}` : 'brak';
}
</script>

<style scoped>
.detail-state {
  display: flex;
  gap: 16px;
  align-items: flex-start;
  max-width: 760px;
}

.detail-state > i {
  display: grid;
  flex: 0 0 46px;
  width: 46px;
  height: 46px;
  place-items: center;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--panel-soft);
  color: var(--text-soft);
  font-size: 1.1rem;
}

.detail-state h2 {
  margin: 4px 0 8px;
}

.detail-state p {
  margin: 0;
}

.detail-error-state > i {
  border-color: color-mix(in srgb, var(--red) 34%, var(--border));
  color: var(--red);
}

.detail-error-state .primary-button {
  width: fit-content;
  margin-top: 18px;
}

.device-access-panel {
  display: grid;
  gap: 18px;
}

.device-access-panel .panel-header p {
  max-width: 720px;
  margin: 6px 0 0;
}

.device-access-form {
  display: grid;
  grid-template-columns: minmax(220px, 1.4fr) minmax(180px, 0.8fr) auto;
  gap: 12px;
  align-items: end;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--panel-soft);
}

.device-access-form label {
  display: grid;
  gap: 7px;
  color: var(--text-soft);
  font-size: 0.78rem;
  font-weight: 650;
}

.device-access-table td:first-child {
  display: grid;
  gap: 4px;
}

.device-access-table td:first-child small {
  color: var(--text-muted);
}

.device-access-table select {
  min-width: 145px;
}

.compact-button {
  min-height: 34px;
  padding: 7px 10px;
  white-space: nowrap;
}

.empty-access-state {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 16px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-sm);
  background: var(--panel-soft);
}

.empty-access-state > i {
  margin-top: 2px;
  color: var(--amber);
}

.empty-access-state p {
  margin: 5px 0 0;
  color: var(--text-muted);
}

.device-decommission-panel {
  display: grid;
  gap: 18px;
  border-color: color-mix(in srgb, var(--red) 24%, var(--border));
}

.manual-rollback-card,
.device-recommission-card {
  display: grid;
  gap: 12px;
  margin-top: 16px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--panel-soft);
}

.manual-rollback-card p,
.device-recommission-card p {
  margin: 5px 0 0;
}

.device-recommission-card > label:not(.device-decommission-confirm) {
  display: grid;
  gap: 7px;
  color: var(--text-soft);
  font-size: 0.78rem;
  font-weight: 650;
}

.device-decommission-identity {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.device-decommission-identity > div {
  display: grid;
  gap: 5px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--panel-soft);
}

.device-decommission-identity small {
  color: var(--text-muted);
  font-size: 0.68rem;
}

.device-decommission-identity strong {
  overflow: hidden;
  color: var(--text-soft);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.75rem;
  text-overflow: ellipsis;
}

.device-factory-reset {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(190px, 0.8fr);
  gap: 12px 16px;
  align-items: end;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--panel-soft);
}

.device-factory-reset > div p {
  margin: 5px 0 0;
}

.device-factory-reset > label:not(.device-decommission-confirm) {
  display: grid;
  gap: 7px;
  color: var(--text-soft);
  font-size: 0.78rem;
  font-weight: 650;
}

.device-factory-reset .device-decommission-confirm {
  grid-column: 1 / -1;
}

.device-factory-reset > button {
  justify-self: end;
}

.device-decommission-form {
  grid-template-columns: 1fr 1fr;
}

.device-decommission-form label:first-child {
  grid-column: 1 / -1;
}

.device-decommission-confirm {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  color: var(--text-soft);
  font-size: 0.76rem;
  line-height: 1.5;
}

.device-decommission-confirm input {
  width: 16px;
  height: 16px;
  margin-top: 2px;
  accent-color: var(--red);
}

.device-decommission-actions {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: center;
  padding-top: 16px;
  border-top: 1px solid var(--border);
}

.device-decommission-actions p {
  margin: 0;
}

.device-decommissioned-state {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 16px;
  border: 1px solid color-mix(in srgb, var(--red) 24%, var(--border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--red) 7%, var(--panel-soft));
}

.device-decommissioned-state > i {
  margin-top: 2px;
  color: var(--red);
}

.device-decommissioned-state p {
  margin: 5px 0 0;
  color: var(--text-muted);
  font-size: 0.76rem;
  line-height: 1.5;
}

@media (max-width: 760px) {
  .device-access-form {
    grid-template-columns: 1fr;
  }

  .device-access-table {
    min-width: 680px;
  }

  .device-decommission-identity,
  .device-decommission-form {
    grid-template-columns: 1fr;
  }

  .device-decommission-form label:first-child {
    grid-column: auto;
  }

  .device-decommission-actions {
    align-items: stretch;
    flex-direction: column;
  }
}
</style>
