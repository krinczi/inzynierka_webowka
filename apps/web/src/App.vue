<template>
  <RouterView v-if="isAuthRoute" />
  <div v-else class="app-shell">
    <aside class="sidebar">
      <RouterLink to="/" class="brand">
        <span class="brand-mark">STM</span>
        <span class="brand-copy">
          <strong>STM32H753</strong>
          <small>IoT Manager</small>
        </span>
      </RouterLink>
      <nav class="nav-list">
        <RouterLink v-for="item in navigation" :key="item.to" :to="item.to">
          <i :class="item.icon" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </nav>
      <div class="sidebar-status" aria-label="Bezpieczeństwo połączenia">
        <span class="sidebar-status-icon"><i class="pi pi-shield" aria-hidden="true" /></span>
        <span>
          <strong>AWS IoT Core</strong>
          <small>Bezpieczny kanał mTLS</small>
        </span>
      </div>
    </aside>

    <main class="content">
      <header class="topbar">
        <div>
          <p class="eyebrow">STM32H753</p>
          <h1>{{ currentTitle }}</h1>
        </div>
        <div class="topbar-actions">
          <button
            type="button"
            class="icon-button theme-toggle"
            :title="themeToggleLabel"
            :aria-label="themeToggleLabel"
            @click="toggleTheme"
          >
            <i :class="theme === 'dark' ? 'pi pi-sun' : 'pi pi-moon'" aria-hidden="true" />
          </button>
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
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from './stores/auth';

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();
const theme = ref<'light' | 'dark'>('light');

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
const themeToggleLabel = computed(() =>
  theme.value === 'dark' ? 'Włącz jasny motyw' : 'Włącz ciemny motyw'
);

function applyTheme(value: 'light' | 'dark') {
  theme.value = value;
  document.documentElement.dataset.theme = value;
  localStorage.setItem('iot-manager-theme', value);
}

function toggleTheme() {
  applyTheme(theme.value === 'dark' ? 'light' : 'dark');
}

onMounted(() => {
  const savedTheme = localStorage.getItem('iot-manager-theme');
  const preferredTheme = window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
  applyTheme(savedTheme === 'light' || savedTheme === 'dark' ? savedTheme : preferredTheme);
});

async function logout() {
  await auth.logout();
  await router.push({ name: 'login' });
}
</script>
