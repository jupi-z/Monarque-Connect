import type { NextFunction, Request, Response } from 'express';
import { currentEventContext } from '../events/event-context.js';

export function requestObservabilityMiddleware(request: Request, response: Response, next: NextFunction): void {
  const startedAt = process.hrtime.bigint();
  response.once('finish', () => {
    const context = currentEventContext();
    const route = request.path;
    console.log(JSON.stringify({
      event: 'http.request.completed',
      requestId: context?.requestId ?? 'unknown',
      correlationId: context?.correlationId ?? 'unknown',
      method: request.method,
      route,
      statusCode: Number(response.statusCode),
      durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
    }));
  });
  next();
}
