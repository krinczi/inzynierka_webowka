<template>
  <RouterView v-if="isAuthRoute" />
  <div v-else class="app-shell">
    <aside class="sidebar">
      <RouterLink to="/" class="brand">
        <span class="brand-mark">STM</span>
        <span>IoT Manager</span>
      </RouterLink>
      <nav class="nav-list">
        <RouterLink v-for="item in navigation" :key="item.to" :to="item.to">
          <i :class="item.icon" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </nav>
    </aside>

    <main class="content">
      <header class="topbar">
        <div>
          <p class="eyebrow">STM32H753</p>
          <h1>{{ currentTitle }}</h1>
        </div>
        <div class="topbar-actions">
          <span v-if="auth.user" class="user-chip">
            <i class="pi pi-user" />
            {{ auth.user.name }}
          </span>
          <button type="button" class="icon-button" title="Wyloguj" @click="logout">
            <i class="pi pi-sign-out" />
          </button>
        </div>
      </header>
      <RouterView />
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from './stores/auth';

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();

const navigation = [
  { to: '/', label: 'Dashboard', icon: 'pi pi-th-large' },
  { to: '/devices', label: 'Urządzenia', icon: 'pi pi-microchip' },
  { to: '/telemetry', label: 'Telemetria', icon: 'pi pi-chart-line' },
  { to: '/events', label: 'Alarmy', icon: 'pi pi-bell' },
  { to: '/diagnostics', label: 'Diagnostyka', icon: 'pi pi-list-check' },
  { to: '/configuration', label: 'Konfiguracja', icon: 'pi pi-sliders-h' },
  { to: '/provisioning', label: 'Provisioning', icon: 'pi pi-key' },
  { to: '/jobs', label: 'Joby', icon: 'pi pi-briefcase' },
  { to: '/firmware', label: 'Firmware', icon: 'pi pi-upload' }
];

const titles: Record<string, string> = {
  dashboard: 'Dashboard',
  devices: 'Urządzenia',
  'device-detail': 'Szczegóły urządzenia',
  telemetry: 'Telemetria',
  events: 'Alarmy i zdarzenia',
  diagnostics: 'Logi i debug',
  configuration: 'Konfiguracja',
  provisioning: 'Provisioning',
  jobs: 'Joby serwisowe',
  firmware: 'Aktualizacje firmware'
};

const isAuthRoute = computed(() => route.meta.public);
const currentTitle = computed(() => titles[String(route.name)] ?? 'Aplikacja');

async function logout() {
  await auth.logout();
  await router.push({ name: 'login' });
}
</script>
