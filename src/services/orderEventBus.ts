import { EventEmitter } from 'events';

export interface OrderUpdatedEvent {
  id: string;
  number: string;
  status: string;
  deliveryDateTime: string | null;
  adminContactPhone: string | null;
  cancelReason: string | null;
  needsManualRefund?: boolean;
  updatedAt: string;
}

export interface OrderEventBus {
  publish(event: OrderUpdatedEvent): void;
  subscribe(orderId: string, listener: (event: OrderUpdatedEvent) => void): () => void;
}

/**
 * Single-instance in-memory order event bus for SSE live updates.
 * Can be swapped behind the OrderEventBus interface for PostgreSQL LISTEN/NOTIFY
 * or Redis Pub/Sub when scaling horizontally across multiple Node instances.
 */
export class InMemoryOrderEventBus implements OrderEventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  private channelFor(orderId: string): string {
    return `order:${orderId}`;
  }

  publish(event: OrderUpdatedEvent): void {
    this.emitter.emit(this.channelFor(event.id), event);
  }

  subscribe(orderId: string, listener: (event: OrderUpdatedEvent) => void): () => void {
    const channel = this.channelFor(orderId);
    this.emitter.on(channel, listener);
    return () => {
      this.emitter.off(channel, listener);
    };
  }
}
