import { markApiAvailable, markApiUnavailable, markCloudDegraded } from './connection-status';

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

const API_URL = import.meta.env.VITE_API_URL ?? '/api';
let accessToken: string | null = null;
let refreshPromise: Promise<boolean> | null = null;

export const SESSION_EXPIRED_EVENT = 'iot-manager:session-expired';

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken() {
  return accessToken;
}

export async function api<T>(path: string, options: RequestInit = {}, retry = true): Promise<T> {
  const hadAccessToken = Boolean(accessToken);
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      headers,
      credentials: 'include'
    });
    markApiAvailable();
  } catch {
    markApiUnavailable();
    throw new Error('Brak połączenia z aplikacją. Sprawdź sieć i spróbuj ponownie.');
  }

  if (response.status === 401 && retry && !path.startsWith('/auth/login')) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      return api<T>(path, options, false);
    }
    if (hadAccessToken) {
      notifySessionExpired();
    }
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: 'Wystąpił błąd API.' }));
    const message = Array.isArray(error.message) ? error.message.join(', ') : error.message;
    if (response.status === 503 && /AWS|MQTT|broker/i.test(message)) {
      markCloudDegraded();
    }
    throw new Error(message);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}

export async function downloadApi(path: string, retry = true): Promise<string> {
  const hadAccessToken = Boolean(accessToken);
  const headers = new Headers();
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      headers,
      credentials: 'include'
    });
    markApiAvailable();
  } catch {
    markApiUnavailable();
    throw new Error('Brak połączenia z aplikacją. Eksport nie został rozpoczęty.');
  }

  if (response.status === 401 && retry) {
    if (await refreshAccessToken()) {
      return downloadApi(path, false);
    }
    if (hadAccessToken) {
      notifySessionExpired();
    }
  }
  if (!response.ok) {
    const error = await response
      .json()
      .catch(() => ({ message: 'Nie udało się utworzyć eksportu.' }));
    throw new Error(Array.isArray(error.message) ? error.message.join(', ') : error.message);
  }

  const disposition = response.headers.get('Content-Disposition') ?? '';
  const fileName = disposition.match(/filename="([^"]+)"/)?.[1] ?? 'iot-export.csv';
  const objectUrl = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(objectUrl);
  return fileName;
}

async function refreshAccessToken() {
  if (!refreshPromise) {
    refreshPromise = performRefresh().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

async function performRefresh() {
  try {
    const response = await fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include'
    });
    markApiAvailable();
    if (!response.ok) {
      setAccessToken(null);
      return false;
    }

    const session = (await response.json()) as AuthResponse;
    setAccessToken(session.accessToken);
    return true;
  } catch {
    markApiUnavailable();
    return false;
  }
}

function notifySessionExpired() {
  window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
}
