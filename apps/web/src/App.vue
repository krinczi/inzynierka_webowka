<template>
  <RouterView v-if="isAuthRoute" />
  <div v-else class="app-shell">
    <a class="skip-link" href="#main-content">Przejdź do treści</a>
    <aside class="sidebar">
      <RouterLink to="/" class="brand">
        <span class="brand-mark">STM</span>
        <span class="brand-copy">
          <strong>STM32H753</strong>
          <small>IoT Manager</small>
        </span>
      </RouterLink>
      <nav class="nav-list" aria-label="Główna nawigacja">
        <RouterLink
          v-for="item in navigation"
          :key="item.to"
          :to="item.to"
          :aria-label="item.label"
          :title="item.label"
        >
          <i :class="item.icon" aria-hidden="true" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </nav>
      <div class="sidebar-status" :aria-label="sidebarConnectionLabel">
        <span class="sidebar-status-icon"><i class="pi pi-shield" aria-hidden="true" /></span>
        <span>
          <strong>AWS IoT Core</strong>
          <small>{{ sidebarConnectionLabel }}</small>
        </span>
      </div>
    </aside>

    <main id="main-content" class="content" tabindex="-1">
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
            <i class="pi pi-user" aria-hidden="true" />
            {{ auth.user.name }}
          </span>
          <button
            type="button"
            class="icon-button"
            title="Wyloguj"
            aria-label="Wyloguj"
            @click="logout"
          >
            <i class="pi pi-sign-out" aria-hidden="true" />
          </button>
        </div>
      </header>
      <div
        v-if="connectionBanner"
        class="connection-banner"
        :class="connectionBanner.tone"
        role="status"
        aria-live="polite"
      >
        <span class="connection-banner-icon" aria-hidden="true">
          <i :class="connectionBanner.icon" />
        </span>
        <div>
          <strong>{{ connectionBanner.title }}</strong>
          <span>{{ connectionBanner.message }}</span>
        </div>
        <button
          type="button"
          class="secondary-button compact-button"
          :disabled="retryingConnection"
          @click="retryConnections"
        >
          <i :class="retryingConnection ? 'pi pi-spin pi-spinner' : 'pi pi-refresh'" />
          {{ retryingConnection ? 'Łączenie…' : 'Ponów' }}
        </button>
      </div>
      <RouterView />
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, SESSION_EXPIRED_EVENT } from './services/api';
import {
  type AwsConnectionStatus,
  updateCloudStatus,
  useConnectionStatus
} from './services/connection-status';
import { retryRealtimeConnection } from './services/realtime';
import { useAuthStore } from './stores/auth';

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();
const theme = ref<'light' | 'dark'>('light');
const retryingConnection = ref(false);
const connection = useConnectionStatus();

const navigation = computed(() => [
  { to: '/', label: 'Dashboard', icon: 'pi pi-th-large' },
  { to: '/devices', label: 'Urządzenia', icon: 'pi pi-microchip' },
  { to: '/telemetry', label: 'Telemetria', icon: 'pi pi-chart-line' },
  { to: '/events', label: 'Alarmy', icon: 'pi pi-bell' },
  { to: '/diagnostics', label: 'Diagnostyka', icon: 'pi pi-list-check' },
  { to: '/configuration', label: 'Konfiguracja', icon: 'pi pi-sliders-h' },
  { to: '/provisioning', label: 'Provisioning', icon: 'pi pi-key' },
  { to: '/jobs', label: 'Joby', icon: 'pi pi-briefcase' },
  { to: '/firmware', label: 'Firmware', icon: 'pi pi-upload' },
  ...(auth.user?.systemRole === 'SYSTEM_ADMIN'
    ? [{ to: '/users', label: 'Użytkownicy', icon: 'pi pi-users' }]
    : [])
]);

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
  firmware: 'Aktualizacje firmware',
  users: 'Użytkownicy i dostęp'
};

const isAuthRoute = computed(() => route.meta.public);
const currentTitle = computed(() => titles[String(route.name)] ?? 'Aplikacja');
const themeToggleLabel = computed(() =>
  theme.value === 'dark' ? 'Włącz jasny motyw' : 'Włącz ciemny motyw'
);

const sidebarConnectionLabel = computed(() => {
  if (connection.cloud === 'connected') return 'Połączenie mTLS aktywne';
  if (connection.cloud === 'disabled') return 'Integracja AWS wyłączona';
  if (connection.cloud === 'degraded') return 'AWS wymaga ponowienia';
  if (connection.api === 'offline') return 'Brak sieci';
  return 'Bezpieczny kanał mTLS';
});

const connectionBanner = computed(() => {
  if (connection.api === 'offline' || connection.api === 'degraded') {
    return {
      title: 'Brak połączenia z aplikacją',
      message: 'Zmiany nie zostaną wysłane, dopóki lokalne API nie będzie ponownie dostępne.',
      icon: 'pi pi-wifi',
      tone: 'is-danger'
    };
  }
  if (connection.cloud === 'degraded') {
    return {
      title: 'AWS IoT jest chwilowo niedostępny',
      message:
        'Niewysłane operacje nie zostały zastosowane. Możesz bezpiecznie ponowić połączenie.',
      icon: 'pi pi-cloud',
      tone: 'is-warning'
    };
  }
  if (connection.realtime === 'offline' || connection.realtime === 'degraded') {
    const attempt = connection.realtimeAttempt
      ? ` Próba ponownego połączenia: ${connection.realtimeAttempt}.`
      : '';
    return {
      title: 'Aktualizacje na żywo są wstrzymane',
      message: `Dane na ekranie mogą być nieaktualne.${attempt}`,
      icon: 'pi pi-sync',
      tone: 'is-warning'
    };
  }
  return null;
});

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
  window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
});

onBeforeUnmount(() => {
  window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
});

watch(
  isAuthRoute,
  (publicRoute) => {
    if (!publicRoute) void refreshCloudStatus();
  },
  { immediate: true }
);

async function refreshCloudStatus() {
  try {
    const status = await api<AwsConnectionStatus>('/aws/status');
    updateCloudStatus(status);
  } catch {
    // Reported by the connection banner.
  }
}

async function retryConnections() {
  retryingConnection.value = true;
  retryRealtimeConnection();
  try {
    const status = await api<AwsConnectionStatus>('/aws/reconnect', { method: 'POST' });
    updateCloudStatus(status);
  } catch {
    // Reported by the connection banner.
  } finally {
    retryingConnection.value = false;
  }
}

function handleSessionExpired() {
  if (isAuthRoute.value) return;
  const redirect = route.fullPath;
  auth.clearSession();
  void router.replace({ name: 'login', query: { redirect, reason: 'session-expired' } });
}

async function logout() {
  await auth.logout();
  await router.push({ name: 'login' });
}
</script>
