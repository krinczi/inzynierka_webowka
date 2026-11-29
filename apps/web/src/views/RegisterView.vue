<template>
  <section class="auth-screen">
    <div class="auth-card">
      <aside class="auth-brand" aria-label="STM32H753 IoT Manager">
        <div class="auth-brand-lockup">
          <span>STM</span>
          <div><strong>STM32H753</strong><small>IoT Manager</small></div>
        </div>

        <div class="auth-brand-copy">
          <p class="eyebrow">Kontrolowany dostęp</p>
          <h2>Konto tworzone z zaproszenia administratora.</h2>
          <p>
            Jednorazowy token łączy nowe konto z właściwą instalacją bez publicznej rejestracji
            produkcyjnej.
          </p>
        </div>

        <div class="auth-trust-list" aria-label="Zabezpieczenia konta">
          <span>Token jednorazowy</span><span>Silne hasło</span><span>Role urządzeń</span>
        </div>
      </aside>

      <div class="auth-panel">
        <p class="eyebrow">Aktywacja konta</p>
        <h1>Rejestracja</h1>
        <p v-if="invitedRegistration" class="muted">
          Tworzysz konto z jednorazowego zaproszenia administratora.
        </p>

        <form class="form-grid" @submit.prevent="submit">
          <label>
            Imię i nazwa
            <input v-model="name" minlength="2" required />
          </label>
          <label>
            E-mail
            <input v-model="email" type="email" autocomplete="email" required />
          </label>
          <label>
            Hasło
            <input
              v-model="password"
              type="password"
              minlength="12"
              maxlength="128"
              pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,}"
              title="Minimum 12 znaków, w tym mała i wielka litera, cyfra oraz znak specjalny."
              autocomplete="new-password"
              required
            />
          </label>
          <label v-if="invitedRegistration">
            Token zaproszenia
            <input v-model="invitationToken" type="password" autocomplete="off" required />
          </label>
          <p class="muted">
            Minimum 12 znaków, w tym mała i wielka litera, cyfra oraz znak specjalny.
          </p>
          <p v-if="error" class="error-box">{{ error }}</p>
          <button type="submit" class="primary-button" :disabled="auth.loading">
            <i class="pi pi-user-plus" />
            Utwórz konto
          </button>
          <RouterLink class="secondary-button" to="/login">
            <i class="pi pi-arrow-left" />
            Wróć do logowania
          </RouterLink>
        </form>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth';

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();
const invitedRegistration = typeof route.query.invite === 'string';
const name = ref('');
const email = ref('');
const password = ref('');
const invitationToken = ref(invitedRegistration ? String(route.query.invite) : '');
const error = ref('');

async function submit() {
  error.value = '';
  try {
    await auth.register(
      name.value,
      email.value,
      password.value,
      invitationToken.value || undefined
    );
    await router.push('/');
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : 'Nie udało się utworzyć konta.';
  }
}
</script>
