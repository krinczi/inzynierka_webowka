<template>
  <section class="auth-screen">
    <div class="auth-panel">
      <p class="eyebrow">STM32H753</p>
      <h1>Logowanie</h1>
      <p class="muted">Demo: admin@example.com / admin123</p>

      <form class="form-grid" @submit.prevent="submit">
        <label>
          E-mail
          <input v-model="email" type="email" autocomplete="email" required />
        </label>
        <label>
          Hasło
          <input v-model="password" type="password" autocomplete="current-password" required />
        </label>
        <p v-if="error" class="error-box">{{ error }}</p>
        <button type="submit" class="primary-button" :disabled="auth.loading">
          <i class="pi pi-sign-in" />
          Zaloguj
        </button>
        <RouterLink class="secondary-button" to="/register">
          <i class="pi pi-user-plus" />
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

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();
const email = ref('admin@example.com');
const password = ref('admin123');
const error = ref('');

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
