import { defineStore } from 'pinia';
import { api, ApiUser, AuthResponse, getAccessToken, setAccessToken } from '../services/api';

interface AuthState {
  user: ApiUser | null;
  accessToken: string | null;
  loading: boolean;
}

export const useAuthStore = defineStore('auth', {
  state: (): AuthState => ({
    user: null,
    accessToken: getAccessToken(),
    loading: false
  }),
  getters: {
    isAuthenticated: (state) => Boolean(state.accessToken && state.user)
  },
  actions: {
    setSession(session: AuthResponse) {
      this.user = session.user;
      this.accessToken = session.accessToken;
      setAccessToken(session.accessToken);
    },
    clearSession() {
      this.user = null;
      this.accessToken = null;
      setAccessToken(null);
    },
    async login(email: string, password: string) {
      this.loading = true;
      try {
        this.setSession(
          await api<AuthResponse>('/auth/login', {
            method: 'POST',
            body: JSON.stringify({ email, password })
          })
        );
      } finally {
        this.loading = false;
      }
    },
    async register(name: string, email: string, password: string, invitationToken?: string) {
      this.loading = true;
      try {
        this.setSession(
          await api<AuthResponse>('/auth/register', {
            method: 'POST',
            body: JSON.stringify({ name, email, password, invitationToken })
          })
        );
      } finally {
        this.loading = false;
      }
    },
    async refresh() {
      const session = await api<AuthResponse>('/auth/refresh', { method: 'POST' }, false);
      this.setSession(session);
    },
    async loadMe() {
      if (!this.accessToken) {
        await this.refresh();
      }
      this.user = await api<ApiUser>('/auth/me');
    },
    async logout() {
      try {
        if (this.accessToken) {
          await api('/auth/logout', { method: 'POST' });
        }
      } finally {
        this.clearSession();
      }
    }
  }
});
