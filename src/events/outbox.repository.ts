import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { DomainEvent } from './domain-event.js';
import { isProductCode, type ProductCode } from '../products/product-code.js';

export type EventDbClient = Pick<PoolClient, 'query'>;

export interface ClaimedOutboxEvent {
  id: string;
  eventType: string;
  eventVersion: number;
  organizationId: string | null;
  establishmentId: string | null;
  productCode: ProductCode | null;
  actorType: string;
  actorId: string | null;
  aggregateType: string;
  aggregateId: string;
  correlationId: string;
  causationId: string | null;
  requestId: string | null;
  dataClassification: string;
  purpose: string;
  payload: Record<string, unknown>;
  status: 'PROCESSING';
  attempts: number;
  lockedBy: string | null;
  claimToken: string;
  occurredAt: Date;
  recordedAt: Date;
}

export interface ClaimOptions {
  workerId: string;
  batchSize: number;
  leaseSeconds: number;
  maxAttempts?: number;
}

export interface OutboxOperationalMetrics {
  pendingTotal: number;
  processingTotal: number;
  failedTotal: number;
  oldestPendingAt: Date | null;
  averageAttempts: number;
  maxAttempts: number;
}

export class OutboxRepository {
  async readOperationalMetrics(client: EventDbClient): Promise<OutboxOperationalMetrics> {
    const result = await client.query(
      `SELECT
         count(*) FILTER (WHERE status = 'PENDING')::int AS pending_total,
         count(*) FILTER (WHERE status = 'PROCESSING')::int AS processing_total,
         count(*) FILTER (WHERE status = 'FAILED')::int AS failed_total,
         min(recorded_at) FILTER (WHERE status = 'PENDING') AS oldest_pending_at,
         COALESCE(avg(attempts), 0)::float AS average_attempts,
         COALESCE(max(attempts), 0)::int AS max_attempts
       FROM outbox_events`,
    );
    const row = result.rows[0] as Record<string, unknown>;
    return {
      pendingTotal: Number(row.pending_total),
      processingTotal: Number(row.processing_total),
      failedTotal: Number(row.failed_total),
      oldestPendingAt: row.oldest_pending_at instanceof Date
        ? row.oldest_pending_at
        : typeof row.oldest_pending_at === 'string' ? new Date(row.oldest_pending_at) : null,
      averageAttempts: Number(row.average_attempts),
      maxAttempts: Number(row.max_attempts),
    };
  }

  async enqueue(client: EventDbClient, event: DomainEvent): Promise<void> {
    await client.query(
      `INSERT INTO outbox_events
        (id, event_type, event_version, occurred_at, organization_id, establishment_id, product_code,
         actor_type, actor_id, aggregate_type, aggregate_id, correlation_id, causation_id,
         request_id, data_classification, purpose, payload_json)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb)`,
      [
        event.eventId,
        event.eventType,
        event.eventVersion,
        event.occurredAt,
        event.organizationId ?? null,
        event.establishmentId ?? null,
        event.productCode ?? null,
        event.actor.type,
        event.actor.id ?? null,
        event.aggregate.type,
        event.aggregate.id,
        event.correlationId,
        event.causationId ?? null,
        event.requestId ?? null,
        event.dataClassification,
        event.purpose,
        JSON.stringify(event.payload),
      ],
    );
  }

  async claimBatch(client: EventDbClient, options: ClaimOptions): Promise<ClaimedOutboxEvent[]> {
    const maxAttempts = options.maxAttempts ?? 8;
    const claimToken = randomUUID();
    await client.query(
      `UPDATE outbox_events
       SET status = 'FAILED', locked_at = null, locked_by = null,
           last_error_code = COALESCE(last_error_code, 'MAX_ATTEMPTS_EXCEEDED'),
           last_error_message = COALESCE(last_error_message, 'maximum attempts exceeded')
       WHERE attempts >= $2
         AND ((status = 'PENDING') OR (status = 'PROCESSING' AND locked_at < now() - ($1 * interval '1 second')))` ,
      [options.leaseSeconds, maxAttempts],
    );
    const result = await client.query(
      `WITH eligible AS (
         SELECT id
         FROM outbox_events
         WHERE attempts < $4
           AND ((status = 'PENDING' AND (next_attempt_at IS NULL OR next_attempt_at <= now()))
            OR (status = 'PROCESSING' AND locked_at < now() - ($3 * interval '1 second')))
         ORDER BY recorded_at
         FOR UPDATE SKIP LOCKED
         LIMIT $1
       )
       UPDATE outbox_events AS e
       SET status = 'PROCESSING', attempts = e.attempts + 1, locked_at = now(), locked_by = $2, claim_token = $5
       FROM eligible
       WHERE e.id = eligible.id
       RETURNING e.*`,
      [options.batchSize, options.workerId, options.leaseSeconds, maxAttempts, claimToken],
    );
    return result.rows.map((row: unknown) => this.mapRow(row));
  }

  async markProcessed(client: EventDbClient, eventId: string, claimToken: string): Promise<void> {
    const result = await client.query(
      `UPDATE outbox_events
       SET status = 'PROCESSED', processed_at = now(), locked_at = null, locked_by = null,
           last_error_code = null, last_error_message = null, claim_token = null
       WHERE id = $1 AND status = 'PROCESSING' AND claim_token = $2`,
      [eventId, claimToken],
    );
    if (result.rowCount !== 1) throw new Error(`Outbox claim lost for event ${eventId}`);
  }

  async markRetry(
    client: EventDbClient,
    eventId: string,
    claimToken: string,
    nextAttemptAt: Date,
    error: { code: string; message: string },
  ): Promise<void> {
    const result = await client.query(
      `UPDATE outbox_events
       SET status = 'PENDING', next_attempt_at = $2, locked_at = null, locked_by = null,
           last_error_code = $4, last_error_message = $5, claim_token = null
       WHERE id = $1 AND status = 'PROCESSING' AND claim_token = $3`,
      [eventId, nextAttemptAt, claimToken, error.code.slice(0, 120), error.message.slice(0, 1000)],
    );
    if (result.rowCount !== 1) throw new Error(`Outbox claim lost for event ${eventId}`);
  }

  async markFailed(
    client: EventDbClient,
    eventId: string,
    claimToken: string,
    error: { code: string; message: string },
  ): Promise<void> {
    const result = await client.query(
      `UPDATE outbox_events
       SET status = 'FAILED', locked_at = null, locked_by = null,
           last_error_code = $3, last_error_message = $4, claim_token = null
       WHERE id = $1 AND status = 'PROCESSING' AND claim_token = $2`,
      [eventId, claimToken, error.code.slice(0, 120), error.message.slice(0, 1000)],
    );
    if (result.rowCount !== 1) throw new Error(`Outbox claim lost for event ${eventId}`);
  }

  private mapRow(row: unknown): ClaimedOutboxEvent {
    const data = row as Record<string, unknown>;
    const productCode = data.product_code;
    if (productCode !== null && productCode !== undefined && !isProductCode(productCode)) {
      throw new Error('Outbox product_code is unsupported');
    }
    return {
      id: String(data.id),
      eventType: String(data.event_type),
      eventVersion: Number(data.event_version),
      organizationId: (data.organization_id as string | null) ?? null,
      establishmentId: (data.establishment_id as string | null) ?? null,
      productCode: (productCode as ProductCode | null | undefined) ?? null,
      actorType: String(data.actor_type),
      actorId: (data.actor_id as string | null) ?? null,
      aggregateType: String(data.aggregate_type),
      aggregateId: String(data.aggregate_id),
      correlationId: String(data.correlation_id),
      causationId: (data.causation_id as string | null) ?? null,
      requestId: (data.request_id as string | null) ?? null,
      dataClassification: String(data.data_classification),
      purpose: String(data.purpose),
      payload: (data.payload_json ?? {}) as Record<string, unknown>,
      status: 'PROCESSING',
      attempts: Number(data.attempts),
      lockedBy: (data.locked_by as string | null) ?? null,
      claimToken: String(data.claim_token),
      occurredAt: data.occurred_at instanceof Date ? data.occurred_at : new Date(String(data.occurred_at)),
      recordedAt: data.recorded_at instanceof Date ? data.recorded_at : new Date(String(data.recorded_at)),
    };
  }
}
