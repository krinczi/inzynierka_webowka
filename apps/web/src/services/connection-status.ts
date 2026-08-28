import { reactive, readonly } from 'vue';

export type ConnectionState =
  'unknown' | 'connecting' | 'connected' | 'reconnecting' | 'degraded' | 'offline' | 'disabled';

export interface AwsConnectionStatus {
  connectionState?: 'DISABLED' | 'IDLE' | 'CONNECTING' | 'CONNECTED' | 'DEGRADED';
  lastConnectedAt?: string | null;
  lastErrorAt?: string | null;
}

const state = reactive({
  api: 'unknown' as ConnectionState,
  realtime: 'connecting' as ConnectionState,
  cloud: 'unknown' as ConnectionState,
  realtimeAttempt: 0,
  lastCloudConnectionAt: null as string | null
});

export function useConnectionStatus() {
  return readonly(state);
}

export function markApiAvailable() {
  state.api = 'connected';
}

export function markApiUnavailable() {
  state.api = navigator.onLine ? 'degraded' : 'offline';
}

export function markCloudDegraded() {
  state.cloud = 'degraded';
}

export function updateCloudStatus(status: AwsConnectionStatus) {
  const states: Record<NonNullable<AwsConnectionStatus['connectionState']>, ConnectionState> = {
    DISABLED: 'disabled',
    IDLE: 'unknown',
    CONNECTING: 'connecting',
    CONNECTED: 'connected',
    DEGRADED: 'degraded'
  };
  state.cloud = status.connectionState ? states[status.connectionState] : 'unknown';
  state.lastCloudConnectionAt = status.lastConnectedAt ?? null;
}

export function markRealtimeConnected() {
  state.realtime = 'connected';
  state.realtimeAttempt = 0;
}

export function markRealtimeReconnecting(attempt: number) {
  state.realtime = attempt > 2 ? 'degraded' : 'reconnecting';
  state.realtimeAttempt = attempt;
}

export function markRealtimeUnavailable() {
  state.realtime = navigator.onLine ? 'degraded' : 'offline';
}
