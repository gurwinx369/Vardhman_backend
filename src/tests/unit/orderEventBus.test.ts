import { describe, expect, it, vi } from 'vitest';
import { InMemoryOrderEventBus, type OrderUpdatedEvent } from '../../services/orderEventBus';

function sampleEvent(id: string, status = 'accepted'): OrderUpdatedEvent {
  return {
    id,
    number: 'VU-1001',
    status,
    deliveryDateTime: '2026-12-31T11:30:00.000Z',
    adminContactPhone: '+919876500001',
    cancelReason: null,
    updatedAt: new Date().toISOString(),
  };
}

describe('InMemoryOrderEventBus', () => {
  it('routes events only to matching orderId subscribers and unsubscribes cleanly', () => {
    const bus = new InMemoryOrderEventBus();
    const listenerA = vi.fn();
    const listenerB = vi.fn();

    const unsubA = bus.subscribe('order-a', listenerA);
    bus.subscribe('order-b', listenerB);

    bus.publish(sampleEvent('order-a', 'accepted'));
    expect(listenerA).toHaveBeenCalledOnce();
    expect(listenerB).not.toHaveBeenCalled();

    unsubA();
    bus.publish(sampleEvent('order-a', 'packed'));
    expect(listenerA).toHaveBeenCalledOnce();
  });
});
