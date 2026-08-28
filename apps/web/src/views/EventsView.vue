<template>
  <section class="events-page" :class="{ 'is-loading': isLoading }">
    <header class="events-overview">
      <div class="events-overview-copy">
        <div class="events-overview-meta">
          <span class="events-monitor-chip">
            <span />
            Monitoring aktywny
          </span>
          <span>{{ latestEventLabel }}</span>
        </div>
        <p class="eyebrow">Centrum zdarzeń</p>
        <h2>Alarmy i zdarzenia</h2>
        <p>
          Oceniaj priorytet alarmów, potwierdzaj reakcję operatora i zachowuj pełny obraz kondycji
          urządzeń.
        </p>
        <div class="toolbar">
          <button class="primary-button" type="button" :disabled="isLoading" @click="loadAll()">
            <i :class="isLoading ? 'pi pi-spin pi-spinner' : 'pi pi-refresh'" />
            {{ isLoading ? 'Pobieranie…' : 'Odśwież zdarzenia' }}
          </button>
          <button class="secondary-button" type="button" @click="exportEvents">
            <i class="pi pi-download" /> Eksport CSV
          </button>
        </div>
      </div>

      <div class="events-overview-stats" aria-label="Podsumowanie zdarzeń">
        <div>
          <span>Wszystkie</span>
          <strong>{{ events.length }}</strong>
          <small>w bieżącym widoku</small>
        </div>
        <div>
          <span>Nowe</span>
          <strong>{{ newCount }}</strong>
          <small>oczekują na reakcję</small>
        </div>
        <div>
          <span>Wysoki priorytet</span>
          <strong>{{ highPriorityCount }}</strong>
          <small>alarmy i krytyczne</small>
        </div>
        <div>
          <span>Obsłużone</span>
          <strong>{{ handledCount }}</strong>
          <small>potwierdzone lub zamknięte</small>
        </div>
      </div>
    </header>

    <div v-if="error" class="events-alert" role="alert">
      <div>
        <i class="pi pi-exclamation-triangle" />
        <span>{{ error }}</span>
      </div>
      <button class="secondary-button compact-button" type="button" @click="loadAll()">
        Spróbuj ponownie
      </button>
    </div>

    <section class="events-priority-section" aria-labelledby="events-priority-title">
      <div class="events-section-heading">
        <div>
          <p class="panel-kicker">Priorytety</p>
          <h2 id="events-priority-title">Rozkład zdarzeń</h2>
        </div>
        <span>Podsumowanie dla aktualnie wybranego zakresu</span>
      </div>

      <div class="events-priority-grid">
        <article
          v-for="severity in severityOptions"
          :key="severity.value"
          class="events-priority-card"
          :class="severity.tone"
        >
          <span class="events-priority-icon"><i :class="severity.icon" /></span>
          <div>
            <span>{{ severity.label }}</span>
            <strong>{{ severityCount(severity.value) }}</strong>
          </div>
          <small>{{ severity.description }}</small>
        </article>
      </div>
    </section>

    <section class="panel events-filter-panel" aria-labelledby="events-filter-title">
      <div class="events-filter-heading">
        <div class="events-filter-copy">
          <span><i class="pi pi-filter" /></span>
          <div>
            <p class="panel-kicker">Zakres danych</p>
            <h2 id="events-filter-title">Filtry zdarzeń</h2>
          </div>
        </div>
        <span class="events-filter-count">
          {{ activeFilterCount ? `${activeFilterCount} aktywne` : 'Brak aktywnych filtrów' }}
        </span>
      </div>

      <form class="events-filter-form" @submit.prevent="loadEvents()">
        <label class="field">
          <span>Urządzenie</span>
          <span class="events-input-wrap">
            <i class="pi pi-microchip" />
            <AppSelect v-model="filters.deviceId" menu-label="Urządzenia">
              <option value="">Wszystkie urządzenia</option>
              <option v-for="device in devices" :key="device.id" :value="device.id">
                {{ device.name }}
              </option>
            </AppSelect>
          </span>
        </label>

        <label class="field">
          <span>Priorytet</span>
          <span class="events-input-wrap">
            <i class="pi pi-exclamation-circle" />
            <AppSelect v-model="filters.severity" menu-label="Priorytety zdarzeń">
              <option value="">Wszystkie priorytety</option>
              <option
                v-for="severity in severityOptions"
                :key="severity.value"
                :value="severity.value"
              >
                {{ severity.label }}
              </option>
            </AppSelect>
          </span>
        </label>

        <label class="field">
          <span>Status obsługi</span>
          <span class="events-input-wrap">
            <i class="pi pi-flag" />
            <AppSelect v-model="filters.status" menu-label="Statusy zdarzeń">
              <option value="">Wszystkie statusy</option>
              <option v-for="status in statusOptions" :key="status.value" :value="status.value">
                {{ status.label }}
              </option>
            </AppSelect>
          </span>
        </label>

        <label class="field">
          <span>Kod zdarzenia</span>
          <span class="events-input-wrap">
            <i class="pi pi-code" />
            <input v-model.trim="filters.code" placeholder="np. TEMP_HIGH" />
          </span>
        </label>

        <div class="events-filter-actions">
          <button
            class="secondary-button"
            type="button"
            :disabled="isLoading"
            @click="resetFilters"
          >
            <i class="pi pi-times" />
            Wyczyść
          </button>
          <button class="primary-button" type="submit" :disabled="isLoading">
            <i class="pi pi-search" />
            Zastosuj
          </button>
        </div>
      </form>
    </section>

    <section class="panel events-feed-panel" aria-labelledby="events-feed-title">
      <div class="events-feed-header">
        <div>
          <p class="panel-kicker">Dziennik operacyjny</p>
          <h2 id="events-feed-title">Strumień alarmów i zdarzeń</h2>
          <p>Najnowsze komunikaty są wyświetlane jako pierwsze.</p>
        </div>
        <span class="events-result-count">{{ events.length }} zdarzeń</span>
      </div>

      <div v-if="events.length" class="events-modern-feed">
        <article
          v-for="event in events"
          :key="event.id"
          class="event-modern-card"
          :class="severityInfo(event.severity).tone"
        >
          <span class="event-severity-icon">
            <i :class="severityInfo(event.severity).icon" />
          </span>

          <div class="event-card-content">
            <div class="event-card-topline">
              <div class="event-card-badges">
                <span class="event-severity-badge">
                  {{ severityInfo(event.severity).label }}
                </span>
                <code>{{ event.code }}</code>
              </div>
              <span class="event-status-badge" :class="statusInfo(event.status).tone">
                <span />
                {{ statusInfo(event.status).label }}
              </span>
            </div>

            <p class="event-message">{{ event.message }}</p>

            <div class="event-card-meta">
              <span><i class="pi pi-microchip" /> {{ deviceName(event.deviceId) }}</span>
              <time :datetime="event.createdAt">
                <i class="pi pi-clock" />
                {{ formatDateTime(event.createdAt) }}
              </time>
            </div>
          </div>

          <div class="event-card-action">
            <button class="secondary-button" type="button" @click="toggleHistory(event.id)">
              <i class="pi pi-history" /> Historia
            </button>
            <button
              v-if="event.status === 'NEW'"
              class="secondary-button"
              type="button"
              :disabled="actionEventId === event.id"
              @click="acknowledge(event.id)"
            >
              <i :class="actionEventId === event.id ? 'pi pi-spin pi-spinner' : 'pi pi-check'" />
              {{ actionEventId === event.id ? 'Zapisywanie…' : 'Potwierdź' }}
            </button>
            <button
              v-else-if="event.status === 'ACKNOWLEDGED'"
              class="secondary-button"
              type="button"
              :disabled="actionEventId === event.id"
              @click="resolveEvent(event.id)"
            >
              <i
                :class="actionEventId === event.id ? 'pi pi-spin pi-spinner' : 'pi pi-check-circle'"
              />
              Zamknij
            </button>
            <button
              v-else
              class="secondary-button"
              type="button"
              :disabled="actionEventId === event.id"
              @click="reopenEvent(event.id)"
            >
              <i :class="actionEventId === event.id ? 'pi pi-spin pi-spinner' : 'pi pi-replay'" />
              Otwórz ponownie
            </button>
          </div>
          <div v-if="expandedHistoryId === event.id" class="event-history">
            <p v-if="historyLoadingId === event.id">Pobieranie historii…</p>
            <ol v-else>
              <li v-for="transition in eventHistory[event.id] ?? []" :key="transition.id">
                <span>{{ transition.fromStatus ?? 'UTWORZONO' }} → {{ transition.toStatus }}</span>
                <time :datetime="transition.createdAt">{{
                  formatDateTime(transition.createdAt)
                }}</time>
              </li>
            </ol>
          </div>
        </article>
      </div>

      <div v-else-if="!isLoading" class="events-empty-state">
        <span><i class="pi pi-check-circle" /></span>
        <h3>Brak zdarzeń w wybranym zakresie</h3>
        <p>To może oznaczać spokojną pracę systemu albo zbyt wąskie kryteria filtrowania.</p>
        <button class="secondary-button" type="button" @click="resetFilters">Wyczyść filtry</button>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import AppSelect from '../components/AppSelect.vue';
import { api, downloadApi } from '../services/api';
import { useRealtimeRefresh } from '../services/realtime';

type EventSeverity = 'INFO' | 'WARNING' | 'ALARM' | 'CRITICAL';
type EventStatus = 'NEW' | 'ACKNOWLEDGED' | 'RESOLVED';

interface Device {
  id: string;
  name: string;
}

interface EventEntry {
  id: string;
  deviceId: string;
  severity: EventSeverity;
  code: string;
  message: string;
  status: EventStatus;
  createdAt: string;
  acknowledgedByUserId?: string;
  acknowledgedAt?: string;
  resolvedByUserId?: string;
  resolvedAt?: string;
  reopenedByUserId?: string;
  reopenedAt?: string;
}

interface EventTransition {
  id: string;
  fromStatus: EventStatus | null;
  toStatus: EventStatus;
  actorUserId: string | null;
  createdAt: string;
}

interface SeverityInfo {
  value: EventSeverity;
  label: string;
  icon: string;
  tone: string;
  description: string;
}

interface StatusInfo {
  value: EventStatus;
  label: string;
  tone: string;
}

const severityOptions: SeverityInfo[] = [
  {
    value: 'CRITICAL',
    label: 'Krytyczne',
    icon: 'pi pi-times-circle',
    tone: 'severity-critical',
    description: 'Natychmiastowa reakcja'
  },
  {
    value: 'ALARM',
    label: 'Alarmy',
    icon: 'pi pi-bell',
    tone: 'severity-alarm',
    description: 'Wymagają obsługi'
  },
  {
    value: 'WARNING',
    label: 'Ostrzeżenia',
    icon: 'pi pi-exclamation-triangle',
    tone: 'severity-warning',
    description: 'Warto obserwować'
  },
  {
    value: 'INFO',
    label: 'Informacyjne',
    icon: 'pi pi-info-circle',
    tone: 'severity-info',
    description: 'Przebieg pracy systemu'
  }
];

const statusOptions: StatusInfo[] = [
  { value: 'NEW', label: 'Nowe', tone: 'event-status-new' },
  { value: 'ACKNOWLEDGED', label: 'Potwierdzone', tone: 'event-status-acknowledged' },
  { value: 'RESOLVED', label: 'Rozwiązane', tone: 'event-status-resolved' }
];

const devices = ref<Device[]>([]);
const events = ref<EventEntry[]>([]);
const isLoading = ref(false);
const actionEventId = ref('');
const expandedHistoryId = ref('');
const historyLoadingId = ref('');
const eventHistory = ref<Record<string, EventTransition[]>>({});
const error = ref('');
const filters = reactive({
  deviceId: '',
  severity: '',
  status: '',
  code: ''
});

const activeFilterCount = computed(() => Object.values(filters).filter(Boolean).length);
const newCount = computed(() => events.value.filter((event) => event.status === 'NEW').length);
const highPriorityCount = computed(
  () => events.value.filter((event) => ['ALARM', 'CRITICAL'].includes(event.severity)).length
);
const handledCount = computed(() => events.value.filter((event) => event.status !== 'NEW').length);
const latestEvent = computed(() => events.value[0]);
const latestEventLabel = computed(() =>
  latestEvent.value
    ? `Ostatnie zdarzenie ${formatTime(latestEvent.value.createdAt)}`
    : 'Brak zdarzeń w zakresie'
);

function severityInfo(severity: EventSeverity): SeverityInfo {
  return severityOptions.find((item) => item.value === severity) ?? severityOptions[3];
}

function statusInfo(status: EventStatus): StatusInfo {
  return statusOptions.find((item) => item.value === status) ?? statusOptions[0];
}

function severityCount(severity: EventSeverity) {
  return events.value.filter((event) => event.severity === severity).length;
}

function eventsPath() {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  return `/events?${params.toString()}`;
}

async function loadEvents(showLoading = true) {
  if (showLoading) isLoading.value = true;
  error.value = '';
  try {
    events.value = await api<EventEntry[]>(eventsPath());
  } catch (loadError) {
    error.value = loadError instanceof Error ? loadError.message : 'Nie udało się pobrać zdarzeń.';
  } finally {
    if (showLoading) isLoading.value = false;
  }
}

async function loadAll(showLoading = true) {
  if (showLoading) isLoading.value = true;
  error.value = '';
  try {
    const [deviceResult, eventResult] = await Promise.all([
      api<Device[]>('/devices'),
      api<EventEntry[]>(eventsPath())
    ]);
    devices.value = deviceResult;
    events.value = eventResult;
  } catch (loadError) {
    error.value = loadError instanceof Error ? loadError.message : 'Nie udało się pobrać zdarzeń.';
  } finally {
    if (showLoading) isLoading.value = false;
  }
}

async function acknowledge(id: string) {
  await transitionEvent(id, 'acknowledge', 'Nie udało się potwierdzić zdarzenia.');
}

async function resolveEvent(id: string) {
  await transitionEvent(id, 'resolve', 'Nie udało się zamknąć zdarzenia.');
}

async function reopenEvent(id: string) {
  await transitionEvent(id, 'reopen', 'Nie udało się ponownie otworzyć zdarzenia.');
}

async function transitionEvent(id: string, action: string, fallbackMessage: string) {
  actionEventId.value = id;
  error.value = '';
  try {
    await api(`/events/${id}/${action}`, { method: 'PATCH' });
    await loadEvents(false);
  } catch (transitionError) {
    error.value = transitionError instanceof Error ? transitionError.message : fallbackMessage;
  } finally {
    actionEventId.value = '';
  }
}

async function toggleHistory(id: string) {
  if (expandedHistoryId.value === id) {
    expandedHistoryId.value = '';
    return;
  }
  expandedHistoryId.value = id;
  if (eventHistory.value[id]) return;
  historyLoadingId.value = id;
  try {
    eventHistory.value[id] = await api<EventTransition[]>(`/events/${id}/history`);
  } catch (historyError) {
    error.value =
      historyError instanceof Error ? historyError.message : 'Nie udało się pobrać historii.';
  } finally {
    historyLoadingId.value = '';
  }
}

async function exportEvents() {
  const params = new URLSearchParams({ resource: 'events', format: 'csv' });
  if (filters.deviceId) params.set('deviceId', filters.deviceId);
  try {
    await downloadApi(`/exports?${params.toString()}`);
  } catch (exportError) {
    error.value =
      exportError instanceof Error ? exportError.message : 'Nie udało się wyeksportować zdarzeń.';
  }
}

async function resetFilters() {
  filters.deviceId = '';
  filters.severity = '';
  filters.status = '';
  filters.code = '';
  await loadEvents();
}

async function refreshLiveData() {
  await loadAll(false);
}

function deviceName(id: string) {
  return devices.value.find((device) => device.id === id)?.name ?? id;
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date(value));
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

onMounted(() => loadAll());
useRealtimeRefresh(['iot.alert', 'iot.status'], refreshLiveData);
</script>

<style src="../events.css"></style>
