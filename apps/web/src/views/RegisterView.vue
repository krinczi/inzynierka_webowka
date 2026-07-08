<template>
  <section class="auth-screen">
    <div class="auth-panel">
      <p class="eyebrow">STM32H753</p>
      <h1>Rejestracja</h1>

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
            minlength="8"
            autocomplete="new-password"
            required
          />
        </label>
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
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth';

const auth = useAuthStore();
const router = useRouter();
const name = ref('');
const email = ref('');
const password = ref('');
const error = ref('');

async function submit() {
  error.value = '';
  try {
    await auth.register(name.value, email.value, password.value);
    await router.push('/');
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : 'Nie udało się utworzyć konta.';
  }
}
</script>
