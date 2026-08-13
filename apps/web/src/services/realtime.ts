import { onBeforeUnmount } from 'vue';
import { io, type Socket } from 'socket.io-client';

export type RealtimeChannel =
  | 'iot.status'
  | 'iot.telemetry'
  | 'iot.capabilities'
  | 'iot.alert'
  | 'iot.diagnostic'
  | 'iot.command.result'
  | 'iot.config.reported'
  | 'iot.job.result';

const REALTIME_URL = import.meta.env.VITE_REALTIME_URL ?? 'http://localhost:3000/realtime';
let socket: Socket | null = null;

function getSocket() {
  if (!socket) {
    socket = io(REALTIME_URL, {
      autoConnect: false,
      transports: ['websocket', 'polling'],
      withCredentials: true
    });
  }

  return socket;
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
