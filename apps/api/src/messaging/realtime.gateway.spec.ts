import { describe, expect, it, vi } from 'vitest';
import { RealtimeGateway } from './realtime.gateway';

describe('RealtimeGateway', () => {
  it('emits a channel payload to connected clients', () => {
    const emit = vi.fn();
    const gateway = new RealtimeGateway();
    (gateway as unknown as { server: { emit: typeof emit } }).server = { emit };

    gateway.publish('iot.telemetry', { deviceId: 'stm32-001', inserted: 2 });

    expect(emit).toHaveBeenCalledWith('iot.telemetry', {
      deviceId: 'stm32-001',
      inserted: 2
    });
  });
});
