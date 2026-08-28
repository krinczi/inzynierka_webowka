<template>
  <section v-if="isAdmin" class="panel ingest-dlq-panel" aria-labelledby="ingest-dlq-title">
    <header class="diagnostics-feed-header ingest-dlq-header">
      <div>
        <p class="panel-kicker">Niezrealizowane dostarczenia</p>
        <h2 id="ingest-dlq-title">Kolejka błędów workera</h2>
        <p>Wiadomości trwale odrzucone przez API można sprawdzić, ponowić albo usunąć.</p>
      </div>
      <span class="diagnostics-result-chip">{{ page?.total ?? 0 }} wpisów</span>
    </header>

    <div v-if="page?.total" class="ingest-dlq-actions">
      <button class="secondary-button" type="button" :disabled="busy" @click="replayAll">
        <i class="pi pi-refresh" /> Ponów wszystkie
      </button>
      <button class="secondary-button is-danger" type="button" :disabled="busy" @click="clearAll">
        <i class="pi pi-trash" /> Usuń wszystkie
      </button>
    </div>

    <p v-if="errorMessage" class="interaction-message is-error" role="alert">
      <i class="pi pi-exclamation-circle" /> {{ errorMessage }}
    </p>
    <p v-if="successMessage" class="interaction-message is-success" role="status">
      <i class="pi pi-check-circle" /> {{ successMessage }}
    </p>

    <div v-if="page?.items.length" class="ingest-dlq-list">
      <article v-for="entry in page.items" :key="entry.id" class="ingest-dlq-entry">
        <div class="ingest-dlq-entry-copy">
          <strong>{{ entry.topic }}</strong>
          <span>
            {{ formatDateTime(entry.failedAt) }} · {{ entry.attempts }}
            {{ entry.attempts === 1 ? 'próba' : 'prób' }}
          </span>
          <p>{{ entry.error }}</p>
          <details>
            <summary>Payload wiadomości</summary>
            <pre>{{ formatPayload(entry.payload) }}</pre>
          </details>
        </div>
        <div class="ingest-dlq-entry-actions">
          <button class="secondary-button" type="button" :disabled="busy" @click="replay(entry.id)">
            <i class="pi pi-refresh" /> Ponów
          </button>
          <button
            class="icon-button"
            type="button"
            :disabled="busy"
            aria-label="Usuń wpis DLQ"
            @click="remove(entry.id)"
          >
            <i class="pi pi-trash" />
          </button>
        </div>
      </article>
    </div>

    <div v-else-if="!busy" class="diagnostics-empty-state ingest-dlq-empty">
      <span><i class="pi pi-check-circle" /></span>
      <h3>Brak niedostarczonych wiadomości</h3>
      <p>Worker nie ma obecnie wpisów wymagających interwencji.</p>
    </div>

    <footer v-if="page && page.total > page.limit" class="ingest-dlq-pagination">
      <button
        class="secondary-button"
        type="button"
        :disabled="busy || page.offset === 0"
        @click="previousPage"
      >
        <i class="pi pi-angle-left" /> Poprzednia
      </button>
      <span>{{ paginationLabel() }}</span>
      <button
        class="secondary-button"
        type="button"
        :disabled="busy || page.offset + page.limit >= page.total"
        @click="nextPage"
      >
        Następna <i class="pi pi-angle-right" />
      </button>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api, type ApiUser } from '../services/api';

interface DeadLetter {
  id: string;
  topic: string;
  payload: Record<string, unknown>;
  receivedAt: string;
  attempts: number;
  error: string;
  failedAt: string;
}

interface DeadLetterPage {
  items: DeadLetter[];
  total: number;
  offset: number;
  limit: number;
}

const isAdmin = ref(false);
const busy = ref(false);
const page = ref<DeadLetterPage | null>(null);
const errorMessage = ref('');
const successMessage = ref('');

async function initialize() {
  try {
    const user = await api<ApiUser>('/auth/me');
    isAdmin.value = user.systemRole === 'SYSTEM_ADMIN';
    if (isAdmin.value) await load(0);
  } catch {
    isAdmin.value = false;
  }
}

async function load(offset = page.value?.offset ?? 0) {
  busy.value = true;
  errorMessage.value = '';
  try {
    page.value = await api<DeadLetterPage>(
      `/operations/ingest/dead-letters?offset=${offset}&limit=25`
    );
  } catch (error) {
    errorMessage.value =
      error instanceof Error ? error.message : 'Nie udało się pobrać kolejki DLQ.';
  } finally {
    busy.value = false;
  }
}

async function replay(id: string) {
  await mutate(
    `/operations/ingest/dead-letters/${encodeURIComponent(id)}/replay`,
    'POST',
    'Wiadomość wróciła do kolejki dostarczeń.'
  );
}

async function remove(id: string) {
  await mutate(
    `/operations/ingest/dead-letters/${encodeURIComponent(id)}`,
    'DELETE',
    'Wpis został usunięty.'
  );
}

async function replayAll() {
  await mutate(
    '/operations/ingest/dead-letters/replay-all',
    'POST',
    'Wszystkie wiadomości wróciły do kolejki dostarczeń.'
  );
}

async function clearAll() {
  if (!window.confirm('Usunąć wszystkie wpisy DLQ? Tej operacji nie można cofnąć.')) return;
  await mutate('/operations/ingest/dead-letters', 'DELETE', 'Kolejka DLQ została wyczyszczona.');
}

async function mutate(path: string, method: 'POST' | 'DELETE', success: string) {
  busy.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    await api(path, { method });
    successMessage.value = success;
    await load(0);
  } catch (error) {
    errorMessage.value =
      error instanceof Error ? error.message : 'Operacja na DLQ nie powiodła się.';
  } finally {
    busy.value = false;
  }
}

function previousPage() {
  if (page.value) void load(Math.max(0, page.value.offset - page.value.limit));
}

function nextPage() {
  if (page.value) void load(page.value.offset + page.value.limit);
}

function paginationLabel() {
  if (!page.value) return '';
  return `${page.value.offset + 1}–${Math.min(page.value.total, page.value.offset + page.value.limit)} z ${page.value.total}`;
}

function formatPayload(payload: Record<string, unknown>) {
  return JSON.stringify(payload, null, 2);
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('pl-PL', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date(value));
}

onMounted(initialize);
</script>
