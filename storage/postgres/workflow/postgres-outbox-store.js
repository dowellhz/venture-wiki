"use strict";

const { OutboxStorePort } = require("../../../core/ports/durable-message-store-port.js");
const { createDomainEventEnvelope } = require("../../../core/contracts/message-envelope.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");

class PostgresOutboxStore extends OutboxStorePort {
  constructor({ query, withClient } = {}) {
    super();
    if (typeof query !== "function") throw new Error("query is required");
    if (typeof withClient !== "function") throw new Error("withClient is required");
    this.query = query;
    this.withClient = withClient;
  }

  async appendEvent(event) {
    return appendEventWithQuery(this.query, event);
  }

  async appendEventWithClient(client, event) {
    if (typeof client?.query !== "function") throw new Error("transaction client is required");
    return appendEventWithQuery(client.query.bind(client), event);
  }

  async claimEvents({ workerId, limit = 50, leaseMs = 30_000, now = new Date() } = {}) {
    const owner = requiredString(workerId, "workerId");
    const batchSize = boundedInteger(limit, 1, 500, "limit");
    const lease = boundedInteger(leaseMs, 1_000, 900_000, "leaseMs");
    const claimedAt = normalizeTimestamp(now, "now");
    return this.withClient((client) => withTransaction(client, async (tx) => {
      const result = await tx.query(`
        WITH claimable AS (
          SELECT event_id
          FROM wiki_outbox_events
          WHERE (
            status = 'pending'
            OR (status = 'dispatching' AND claim_expires_at <= $1::timestamptz)
          )
            AND available_at <= $1::timestamptz
          ORDER BY available_at ASC, occurred_at ASC, event_id ASC
          FOR UPDATE SKIP LOCKED
          LIMIT $2
        )
        UPDATE wiki_outbox_events event
        SET status = 'dispatching',
            attempts = event.attempts + 1,
            claimed_by = $3,
            claim_expires_at = $1::timestamptz + ($4 * interval '1 millisecond'),
            updated_at = $1::timestamptz
        FROM claimable
        WHERE event.event_id = claimable.event_id
        RETURNING event.*
      `, [claimedAt, batchSize, owner, lease]);
      return (result?.rows || []).map(toOutboxEvent);
    }));
  }

  async markDelivered({ eventId, workerId, deliveredAt = new Date() } = {}) {
    const result = await this.query(`
      UPDATE wiki_outbox_events
      SET status = 'delivered',
          delivered_at = $3::timestamptz,
          claimed_by = '',
          claim_expires_at = NULL,
          last_error = '',
          updated_at = $3::timestamptz
      WHERE event_id = $1
        AND status = 'dispatching'
        AND claimed_by = $2
        AND claim_expires_at > $3::timestamptz
      RETURNING event_id
    `, [requiredString(eventId, "eventId"), requiredString(workerId, "workerId"), normalizeTimestamp(deliveredAt, "deliveredAt")]);
    return { applied: Boolean(result?.rows?.length), eventId: String(eventId || "") };
  }

  async markFailed({
    eventId,
    workerId,
    error,
    retryAt = new Date(),
    deadLetter = false,
    now = new Date()
  } = {}) {
    const failedAt = normalizeTimestamp(now, "now");
    const result = await this.query(`
      UPDATE wiki_outbox_events
      SET status = $4,
          available_at = $5::timestamptz,
          claimed_by = '',
          claim_expires_at = NULL,
          last_error = $6,
          updated_at = $3::timestamptz
      WHERE event_id = $1
        AND status = 'dispatching'
        AND claimed_by = $2
        AND claim_expires_at > $3::timestamptz
      RETURNING event_id, status
    `, [
      requiredString(eventId, "eventId"),
      requiredString(workerId, "workerId"),
      failedAt,
      deadLetter ? "dead_letter" : "pending",
      normalizeTimestamp(retryAt, "retryAt"),
      String(error?.message || error || "delivery failed").slice(0, 2000)
    ]);
    return {
      applied: Boolean(result?.rows?.length),
      eventId: String(eventId || ""),
      status: result?.rows?.[0]?.status || ""
    };
  }

  async readDeliveryHealth({ now = new Date() } = {}) {
    const result = await this.query(`
      SELECT
        count(*) FILTER (WHERE status = 'pending')::int AS pending_count,
        count(*) FILTER (WHERE status = 'dispatching')::int AS dispatching_count,
        count(*) FILTER (WHERE status = 'dead_letter')::int AS dead_letter_count,
        COALESCE(max(attempts) FILTER (WHERE status <> 'delivered'), 0)::int AS max_attempts,
        COALESCE(
          extract(epoch FROM ($1::timestamptz - min(occurred_at)
            FILTER (WHERE status IN ('pending', 'dispatching')))) * 1000,
          0
        )::bigint AS oldest_undelivered_age_ms
      FROM wiki_outbox_events
    `, [normalizeTimestamp(now, "now")]);
    const row = result?.rows?.[0] || {};
    return {
      pending: Number(row.pending_count || 0),
      dispatching: Number(row.dispatching_count || 0),
      deadLetter: Number(row.dead_letter_count || 0),
      maxAttempts: Number(row.max_attempts || 0),
      oldestUndeliveredAgeMs: Math.max(0, Number(row.oldest_undelivered_age_ms || 0))
    };
  }
}

async function appendEventWithQuery(query, event) {
  const value = createDomainEventEnvelope(event);
  const result = await query(`
    INSERT INTO wiki_outbox_events (
      event_id, event_type, aggregate_type, aggregate_id, aggregate_revision,
      occurred_at, correlation_id, causation_id, producer, payload
    ) VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7, $8, $9, $10::jsonb)
    ON CONFLICT (event_id) DO NOTHING
    RETURNING event_id
  `, [
    value.eventId,
    value.eventType,
    value.aggregateType,
    value.aggregateId,
    value.aggregateRevision,
    value.occurredAt,
    value.correlationId,
    value.causationId || "",
    value.producer,
    JSON.stringify(value.payload)
  ]);
  return { appended: Boolean(result?.rows?.length), eventId: value.eventId };
}

function toOutboxEvent(row = {}) {
  return {
    event: createDomainEventEnvelope({
      eventId: row.event_id,
      eventType: row.event_type,
      aggregateType: row.aggregate_type,
      aggregateId: row.aggregate_id,
      aggregateRevision: row.aggregate_revision,
      occurredAt: row.occurred_at,
      correlationId: row.correlation_id,
      causationId: row.causation_id,
      producer: row.producer,
      payload: row.payload
    }),
    delivery: Object.freeze({
      attempts: Number(row.attempts || 0),
      claimedBy: String(row.claimed_by || ""),
      claimExpiresAt: normalizeTimestamp(row.claim_expires_at, "claimExpiresAt")
    })
  };
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

function boundedInteger(value, minimum, maximum, label) {
  const normalized = Number(value);
  if (!Number.isSafeInteger(normalized) || normalized < minimum || normalized > maximum) {
    throw new Error(`${label} must be an integer between ${minimum} and ${maximum}`);
  }
  return normalized;
}

function normalizeTimestamp(value, label) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${label} must be a valid timestamp`);
  return date.toISOString();
}

module.exports = { PostgresOutboxStore, appendEventWithQuery, toOutboxEvent };
