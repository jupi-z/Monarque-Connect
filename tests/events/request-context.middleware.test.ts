import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { currentEventContext } from '../../src/events/event-context.js';
import { requestContextMiddleware } from '../../src/events/request-context.middleware.js';
import { requestObservabilityMiddleware } from '../../src/http/request-observability.middleware.js';

function response(): EventEmitter & { setHeader: ReturnType<typeof vi.fn>; statusCode: number } {
  const value = new EventEmitter() as EventEmitter & { setHeader: ReturnType<typeof vi.fn>; statusCode: number };
  value.setHeader = vi.fn();
  value.statusCode = 204;
  return value;
}

describe('request observability middleware', () => {
  it('propagates valid IDs and rejects untrusted values', () => {
    const res = response();
    const next = vi.fn();
    requestContextMiddleware({ header: (name: string) => name === 'x-request-id' ? '11111111-1111-4111-8111-111111111111' : 'not-an-id' } as never, res as never, next);

    expect(res.setHeader).toHaveBeenNthCalledWith(1, 'X-Request-Id', '11111111-1111-4111-8111-111111111111');
    expect(res.setHeader).toHaveBeenNthCalledWith(2, 'X-Correlation-Id', expect.stringMatching(/^[a-f0-9-]{36}$/));
    expect(next).toHaveBeenCalledOnce();
    expect(currentEventContext()).toBeUndefined();
  });

  it('writes a completion event without query strings or request payloads', () => {
    const res = response();
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      requestContextMiddleware({ header: () => undefined } as never, res as never, () => {
        requestObservabilityMiddleware({ method: 'GET', path: '/health/live', originalUrl: '/health/live?secret=do-not-log', body: { secret: 'do-not-log' } } as never, res as never, () => undefined);
      });
      res.emit('finish');
      expect(log).toHaveBeenCalledOnce();
      const entry = JSON.parse(String(log.mock.calls[0]?.[0])) as Record<string, unknown>;
      expect(entry).toMatchObject({ event: 'http.request.completed', method: 'GET', route: '/health/live', statusCode: 204 });
      expect(entry).not.toHaveProperty('body');
      expect(String(entry.route)).not.toContain('?');
    } finally {
      log.mockRestore();
    }
  });
});
