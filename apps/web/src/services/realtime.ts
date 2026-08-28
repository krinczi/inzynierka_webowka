import { onBeforeUnmount } from 'vue';
import { io, type Socket } from 'socket.io-client';
import {
  markRealtimeConnected,
  markRealtimeReconnecting,
  markRealtimeUnavailable
} from './connection-status';

export type RealtimeChannel =
  | 'iot.status'
  | 'iot.telemetry'
  | 'iot.capabilities'
  | 'iot.alert'
  | 'iot.diagnostic'
  | 'iot.command.result'
  | 'iot.config.reported'
  | 'iot.job.result';

const REALTIME_URL = import.meta.env.VITE_REALTIME_URL ?? '/realtime';
let socket: Socket | null = null;
let listenersInstalled = false;

function getSocket() {
  if (!socket) {
    socket = io(REALTIME_URL, {
      autoConnect: false,
      transports: ['websocket', 'polling'],
      withCredentials: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1_000,
      reconnectionDelayMax: 15_000,
      randomizationFactor: 0.4,
      timeout: 10_000
    });
    installConnectionListeners(socket);
  }

  return socket;
}

function installConnectionListeners(realtime: Socket) {
  if (listenersInstalled) return;
  listenersInstalled = true;

  realtime.on('connect', markRealtimeConnected);
  realtime.on('disconnect', markRealtimeUnavailable);
  realtime.on('connect_error', markRealtimeUnavailable);
  realtime.io.on('reconnect_attempt', markRealtimeReconnecting);
  window.addEventListener('offline', markRealtimeUnavailable);
  window.addEventListener('online', retryRealtimeConnection);
}

export function retryRealtimeConnection() {
  const realtime = getSocket();
  if (!realtime.connected) {
    realtime.connect();
  }
}

export function useRealtimeRefresh(
  channels: RealtimeChannel[],
  refresh: () => Promise<void> | void,
  delayMs = 500
) {
  const realtime = getSocket();
  let refreshTimer: number | undefined;

  const scheduleRefresh = () => {
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => {
      void Promise.resolve(refresh()).catch((error) => {
        console.error('Realtime refresh failed', error);
      });
    }, delayMs);
  };

  for (const channel of channels) {
    realtime.on(channel, scheduleRefresh);
  }

  if (!realtime.connected) {
    realtime.connect();
  }

  onBeforeUnmount(() => {
    window.clearTimeout(refreshTimer);
    for (const channel of channels) {
      realtime.off(channel, scheduleRefresh);
    }
  });
}
