import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { createDispatcher, EventModule } from '../../src/events/event.module.js';
import { EventWorker } from '../../src/events/event-worker.js';
import { EventDispatcher } from '../../src/events/event-dispatcher.js';
import type { ClaimedOutboxEvent, EventDbClient } from '../../src/events/outbox.repository.js';
import { OutboxRepository } from '../../src/events/outbox.repository.js';
import { PrismaFoundationProbeService } from '../../src/events/prisma-foundation-probe.service.js';

describe('EventModule', () => {
  it('registers the durable event infrastructure without an HTTP business controller', () => {
    const providers = Reflect.getMetadata('providers', EventModule) as unknown[];
    const controllers = Reflect.getMetadata('controllers', EventModule) as unknown[] | undefined;

    expect(providers).toContain(OutboxRepository);
    expect(providers).toContain(PrismaFoundationProbeService);
    expect(providers.some((provider) =>
      provider === EventWorker ||
      (typeof provider === 'object' && provider !== null && 'provide' in provider && provider.provide === EventWorker),
    )).toBe(true);
    expect(controllers ?? []).toHaveLength(0);
  });

  it('records goods receipt creation events without running inventory confirmation', async () => {
    const handler = () => vi.fn((...args: [EventDbClient, ClaimedOutboxEvent]) => {
      void args;
      return Promise.resolve();
    });
    const probe = {
      consumerName: 'foundation-probe-projection' as const,
      handle: handler(),
    };
    const inventory = {
      consumerName: 'inventory-goods-receipt' as const,
      handle: handler(),
    };
    const receipts = {
      consumerName: 'inventory-event-sink',
      handle: handler(),
    };
    const intelligence = {
      consumerName: 'intelligence-projection' as const,
      eventTypes: [],
      handle: handler(),
    };
    const dispatcher = createDispatcher(probe, inventory, receipts, intelligence);
    const event = {
      id: '123e4567-e89b-42d3-a456-426614174010',
      eventType: 'purchases.goods_receipt.created.v1',
      eventVersion: 1,
    } as ClaimedOutboxEvent;
    const client = { query: vi.fn() } as unknown as EventDbClient;

    expect(dispatcher).toBeInstanceOf(EventDispatcher);
    await expect(dispatcher.dispatch(client, event)).resolves.toEqual(['inventory-event-sink']);
    expect(receipts.handle).toHaveBeenCalledWith(client, event);
    expect(inventory.handle).not.toHaveBeenCalled();
  });
});
