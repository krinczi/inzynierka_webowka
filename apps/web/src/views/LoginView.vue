<template>
  <section class="auth-screen">
    <div class="auth-panel">
      <p class="eyebrow">STM32H753</p>
      <h1>Logowanie</h1>
      <p class="muted">Zaloguj się na konto przypisane do systemu zarządzania urządzeniami.</p>
      <p v-if="sessionExpired" class="session-notice" role="status">
        Sesja wygasła. Zaloguj się ponownie, aby bezpiecznie kontynuować pracę.
      </p>

      <form class="form-grid" :aria-busy="auth.loading" @submit.prevent="submit">
        <label>
          E-mail
          <input
            v-model="email"
            type="email"
            autocomplete="email"
            placeholder="nazwa@firma.pl"
            required
          />
        </label>
        <label>
          Hasło
          <input
            v-model="password"
            type="password"
            autocomplete="current-password"
            placeholder="Wpisz hasło"
            required
          />
        </label>
        <p v-if="error" class="error-box" role="alert">{{ error }}</p>
        <button type="submit" class="primary-button" :disabled="auth.loading">
          <i class="pi pi-sign-in" aria-hidden="true" />
          {{ auth.loading ? 'Logowanie…' : 'Zaloguj' }}
        </button>
        <RouterLink v-if="publicRegistrationEnabled" class="secondary-button" to="/register">
          <i class="pi pi-user-plus" aria-hidden="true" />
          Załóż konto
        </RouterLink>
      </form>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import { publicRegistrationEnabled } from '../runtime-config';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();
const email = ref('');
const password = ref('');
const error = ref('');
const sessionExpired = ref(route.query.reason === 'session-expired');

async function submit() {
  error.value = '';
  try {
    await auth.login(email.value, password.value);
    await router.push(String(route.query.redirect ?? '/'));
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : 'Nie udało się zalogować.';
  }
}
</script>
