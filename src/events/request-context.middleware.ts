import type { NextFunction, Request, Response } from 'express';
import { createRequestContext, runWithEventContext } from './event-context.js';

export function requestContextMiddleware(request: Request, response: Response, next: NextFunction): void {
  const requestId = acceptedId(request.header('x-request-id'));
  const correlationId = acceptedId(request.header('x-correlation-id'));
  const context = createRequestContext({
    ...(requestId ? { requestId } : {}),
    ...(correlationId ? { correlationId } : {}),
  });
  response.setHeader('X-Request-Id', context.requestId);
  response.setHeader('X-Correlation-Id', context.correlationId);
  runWithEventContext(context, next);
}

function acceptedId(value: string | undefined): string | undefined {
  return value && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value) ? value : undefined;
}
