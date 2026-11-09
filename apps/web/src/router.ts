import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from './stores/auth';
import { publicRegistrationEnabled } from './runtime-config';
import './sage-pages.css';

const LoginView = () => import('./views/LoginView.vue');
const RegisterView = () => import('./views/RegisterView.vue');
const DashboardView = () => import('./views/DashboardView.vue');
const DevicesView = () => import('./views/DevicesView.vue');
const DeviceDetailView = () => import('./views/DeviceDetailView.vue');
const TelemetryView = () => import('./views/TelemetryView.vue');
const EventsView = () => import('./views/EventsView.vue');
const DiagnosticsView = () => import('./views/DiagnosticsView.vue');
const ConfigurationView = () => import('./views/ConfigurationView.vue');
const ProvisioningView = () => import('./views/ProvisioningView.vue');
const JobsView = () => import('./views/JobsView.vue');
const FirmwareView = () => import('./views/FirmwareView.vue');
const UsersView = () => import('./views/UsersView.vue');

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
    { path: '/firmware', name: 'firmware', component: FirmwareView },
    { path: '/users', name: 'users', component: UsersView, meta: { adminOnly: true } },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: DashboardView,
      meta: { unknownRoute: true }
    }
  ]
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  if (to.name === 'register' && !publicRegistrationEnabled && !to.query.invite) {
    return { name: 'login' };
  }
  if (to.meta.public) {
    return true;
  }
  if (to.meta.unknownRoute && auth.isAuthenticated) {
    return { name: 'dashboard' };
  }
  if (auth.isAuthenticated) {
    if (to.meta.adminOnly && auth.user?.systemRole !== 'SYSTEM_ADMIN') {
      return { name: 'dashboard' };
    }
    return true;
  }
  try {
    await auth.loadMe();
    if (to.meta.adminOnly && auth.user?.systemRole !== 'SYSTEM_ADMIN') {
      return { name: 'dashboard' };
    }
    if (to.meta.unknownRoute) {
      return { name: 'dashboard' };
    }
    return true;
  } catch (caught) {
    if (to.meta.unknownRoute) {
      return { name: 'login' };
    }
    const message = caught instanceof Error ? caught.message : '';
    return {
      name: 'login',
      query: {
        redirect: to.fullPath,
        ...(sessionExpired(message) ? { reason: 'session-expired' } : {})
      }
    };
  }
});

function sessionExpired(message: string) {
  return /wygas|unieważn/i.test(message);
}
