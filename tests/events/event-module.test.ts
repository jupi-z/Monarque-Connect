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
    const probe = {
      consumerName: 'foundation-probe-projection',
      handle: vi.fn(async (_client: EventDbClient, _event: ClaimedOutboxEvent): Promise<void> => undefined),
    };
    const inventory = {
      consumerName: 'inventory-goods-receipt',
      handle: vi.fn(async (_client: EventDbClient, _event: ClaimedOutboxEvent): Promise<void> => undefined),
    };
    const receipts = {
      consumerName: 'inventory-event-sink',
      handle: vi.fn(async (_client: EventDbClient, _event: ClaimedOutboxEvent): Promise<void> => undefined),
    };
    const intelligence = {
      consumerName: 'intelligence-projection',
      eventTypes: [],
      handle: vi.fn(async (_client: EventDbClient, _event: ClaimedOutboxEvent): Promise<void> => undefined),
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
