export interface ApiUser {
  id: string;
  email: string;
  name: string;
  systemRole: string;
  createdAt: string;
}

export interface AuthResponse {
  accessToken: string;
  user: ApiUser;
}

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000/api';
let accessToken = localStorage.getItem('iot_access_token');

export function setAccessToken(token: string | null) {
  accessToken = token;
  if (token) {
    localStorage.setItem('iot_access_token', token);
  } else {
    localStorage.removeItem('iot_access_token');
  }
}

export function getAccessToken() {
  return accessToken;
}

export async function api<T>(path: string, options: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
    credentials: 'include'
  });

  if (response.status === 401 && retry && !path.startsWith('/auth/login')) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      return api<T>(path, options, false);
    }
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: 'Wystąpił błąd API.' }));
    throw new Error(Array.isArray(error.message) ? error.message.join(', ') : error.message);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}

async function refreshAccessToken() {
  const response = await fetch(`${API_URL}/auth/refresh`, {
    method: 'POST',
    credentials: 'include'
  });

  if (!response.ok) {
    setAccessToken(null);
    return false;
  }

  const session = (await response.json()) as AuthResponse;
  setAccessToken(session.accessToken);
  return true;
}
