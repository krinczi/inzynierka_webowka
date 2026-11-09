<template>
  <section class="page-stack users-page">
    <section class="panel users-hero">
      <div>
        <p class="eyebrow">Administracja dostępem</p>
        <h2>Konta użytkowników</h2>
        <p class="muted">
          Najpierw zaproś użytkownika do utworzenia konta. Dopiero istniejące konto można przypisać
          do urządzenia jako właściciela, technika, operatora albo obserwatora.
        </p>
      </div>
      <span class="users-count">{{ users.length }} kont</span>
    </section>

    <section class="panel users-invitation-panel">
      <div class="panel-header">
        <div>
          <p class="eyebrow">Jednorazowe zaproszenie</p>
          <h2>Zaproś użytkownika</h2>
          <p class="muted">
            Link jest ważny 24 godziny i zostanie pokazany tylko teraz. Użytkownik sam ustawi hasło.
          </p>
        </div>
      </div>

      <form class="users-invitation-form" @submit.prevent="createInvitation">
        <label>
          Imię i nazwisko
          <input v-model.trim="invitationName" minlength="2" maxlength="120" required />
        </label>
        <label>
          E-mail
          <input v-model.trim="invitationEmail" type="email" autocomplete="off" required />
        </label>
        <button class="primary-button" type="submit" :disabled="creatingInvitation">
          <i :class="creatingInvitation ? 'pi pi-spin pi-spinner' : 'pi pi-send'" />
          {{ creatingInvitation ? 'Tworzenie…' : 'Utwórz zaproszenie' }}
        </button>
      </form>

      <div v-if="createdInvitation" class="users-invitation-result" role="status">
        <div>
          <strong>Link dla {{ createdInvitation.email }}</strong>
          <small>Wygasa {{ new Date(createdInvitation.expiresAt).toLocaleString() }}</small>
        </div>
        <input
          ref="invitationLinkInput"
          :value="invitationLink"
          readonly
          aria-label="Link zaproszenia"
        />
        <button class="secondary-button" type="button" @click="copyInvitationLink">
          <i class="pi pi-copy" /> Kopiuj link
        </button>
      </div>

      <p v-if="successMessage" class="success-message">{{ successMessage }}</p>
      <p v-if="errorMessage" class="error-message">{{ errorMessage }}</p>
    </section>

    <section class="panel">
      <div class="panel-header">
        <div>
          <p class="eyebrow">Katalog kont</p>
          <h2>Użytkownicy systemu</h2>
        </div>
        <button class="secondary-button" type="button" :disabled="loading" @click="loadUsers">
          <i :class="loading ? 'pi pi-spin pi-spinner' : 'pi pi-refresh'" /> Odśwież
        </button>
      </div>

      <div class="table-scroll">
        <table class="data-table users-table">
          <thead>
            <tr>
              <th>Użytkownik</th>
              <th>Rola systemowa</th>
              <th>Utworzono</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="user in users" :key="user.id">
              <td>
                <strong>{{ user.name }}</strong>
                <small>{{ user.email }}</small>
              </td>
              <td><StatusBadge :label="user.systemRole" /></td>
              <td>{{ new Date(user.createdAt).toLocaleString() }}</td>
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
import { api, type ApiUser } from '../services/api';

interface CreatedInvitation {
  id: string;
  email: string;
  name: string;
  expiresAt: string;
  token: string;
}

const users = ref<ApiUser[]>([]);
const invitationName = ref('');
const invitationEmail = ref('');
const createdInvitation = ref<CreatedInvitation | null>(null);
const invitationLinkInput = ref<HTMLInputElement | null>(null);
const creatingInvitation = ref(false);
const loading = ref(false);
const successMessage = ref('');
const errorMessage = ref('');
const invitationLink = computed(() =>
  createdInvitation.value
    ? `${window.location.origin}/register?invite=${encodeURIComponent(createdInvitation.value.token)}`
    : ''
);

async function loadUsers() {
  loading.value = true;
  errorMessage.value = '';
  try {
    users.value = await api<ApiUser[]>('/users');
  } catch (error) {
    errorMessage.value =
      error instanceof Error ? error.message : 'Nie udało się pobrać kont użytkowników.';
  } finally {
    loading.value = false;
  }
}

async function createInvitation() {
  creatingInvitation.value = true;
  createdInvitation.value = null;
  successMessage.value = '';
  errorMessage.value = '';
  try {
    createdInvitation.value = await api<CreatedInvitation>('/users/invitations', {
      method: 'POST',
      body: JSON.stringify({ name: invitationName.value, email: invitationEmail.value })
    });
    invitationName.value = '';
    invitationEmail.value = '';
  } catch (error) {
    errorMessage.value =
      error instanceof Error ? error.message : 'Nie udało się utworzyć zaproszenia.';
  } finally {
    creatingInvitation.value = false;
  }
}

async function copyInvitationLink() {
  try {
    await navigator.clipboard.writeText(invitationLink.value);
    successMessage.value = 'Link zaproszenia skopiowano.';
    errorMessage.value = '';
  } catch {
    invitationLinkInput.value?.select();
    errorMessage.value = 'Przeglądarka zablokowała schowek. Skopiuj zaznaczony link ręcznie.';
  }
}

onMounted(loadUsers);
</script>

<style scoped>
.users-page,
.users-invitation-panel {
  display: grid;
  gap: 18px;
}

.users-hero {
  display: flex;
  justify-content: space-between;
  gap: 20px;
  align-items: flex-start;
}

.users-hero h2,
.users-invitation-panel h2 {
  margin: 4px 0 6px;
}

.users-hero p {
  max-width: 760px;
}

.users-count {
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--text-soft);
  white-space: nowrap;
}

.users-invitation-form {
  display: grid;
  grid-template-columns: minmax(220px, 1fr) minmax(240px, 1fr) auto;
  gap: 12px;
  align-items: end;
}

.users-invitation-form label {
  display: grid;
  gap: 7px;
  color: var(--text-soft);
  font-size: 0.78rem;
  font-weight: 650;
}

.users-invitation-result {
  display: grid;
  grid-template-columns: minmax(180px, 0.7fr) minmax(260px, 1.5fr) auto;
  gap: 12px;
  align-items: center;
  padding: 16px;
  border: 1px solid color-mix(in srgb, var(--green) 30%, var(--border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--green) 7%, var(--panel-soft));
}

.users-invitation-result > div,
.users-table td:first-child {
  display: grid;
  gap: 4px;
}

.users-invitation-result small,
.users-table small {
  color: var(--text-muted);
}

@media (max-width: 760px) {
  .users-hero {
    flex-direction: column;
  }

  .users-invitation-form,
  .users-invitation-result {
    grid-template-columns: 1fr;
  }

  .users-table {
    min-width: 620px;
  }
}
</style>
