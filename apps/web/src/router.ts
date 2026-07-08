import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from './stores/auth';
import ConfigurationView from './views/ConfigurationView.vue';
import DashboardView from './views/DashboardView.vue';
import DeviceDetailView from './views/DeviceDetailView.vue';
import DevicesView from './views/DevicesView.vue';
import DiagnosticsView from './views/DiagnosticsView.vue';
import EventsView from './views/EventsView.vue';
import FirmwareView from './views/FirmwareView.vue';
import JobsView from './views/JobsView.vue';
import LoginView from './views/LoginView.vue';
import ProvisioningView from './views/ProvisioningView.vue';
import RegisterView from './views/RegisterView.vue';
import TelemetryView from './views/TelemetryView.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', name: 'login', component: LoginView, meta: { public: true } },
    { path: '/register', name: 'register', component: RegisterView, meta: { public: true } },
    { path: '/', name: 'dashboard', component: DashboardView },
    { path: '/devices', name: 'devices', component: DevicesView },
    { path: '/devices/:id', name: 'device-detail', component: DeviceDetailView },
    { path: '/telemetry', name: 'telemetry', component: TelemetryView },
    { path: '/events', name: 'events', component: EventsView },
    { path: '/diagnostics', name: 'diagnostics', component: DiagnosticsView },
    { path: '/configuration', name: 'configuration', component: ConfigurationView },
    { path: '/provisioning', name: 'provisioning', component: ProvisioningView },
    { path: '/jobs', name: 'jobs', component: JobsView },
    { path: '/firmware', name: 'firmware', component: FirmwareView }
  ]
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  if (to.meta.public) {
    return true;
  }
  if (auth.isAuthenticated) {
    return true;
  }
  try {
    await auth.loadMe();
    return true;
  } catch {
    return { name: 'login', query: { redirect: to.fullPath } };
  }
});
