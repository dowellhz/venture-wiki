"use strict";

const { InboxStorePort } = require("../../../core/ports/durable-message-store-port.js");

class PostgresInboxStore extends InboxStorePort {
  constructor({ query } = {}) {
    super();
    if (typeof query !== "function") throw new Error("query is required");
    this.query = query;
  }

  async claimEffect({
    consumer,
    eventId,
    effectKey,
    workerId,
    leaseMs = 30_000,
    now = new Date()
  } = {}) {
    const values = normalizeIdentity({ consumer, eventId, effectKey, workerId });
    const claimedAt = normalizeTimestamp(now, "now");
    const lease = boundedInteger(leaseMs, 1_000, 900_000, "leaseMs");
    const result = await this.query(`
      INSERT INTO wiki_consumer_inbox (
        consumer, event_id, effect_key, claimed_by, claim_expires_at
      ) VALUES ($1, $2, $3, $4, $5::timestamptz + ($6 * interval '1 millisecond'))
      ON CONFLICT (consumer, event_id, effect_key) DO UPDATE
      SET claimed_by = EXCLUDED.claimed_by,
          claim_expires_at = EXCLUDED.claim_expires_at,
          attempts = wiki_consumer_inbox.attempts + 1,
          last_error = '',
          updated_at = $5::timestamptz
      WHERE wiki_consumer_inbox.status = 'processing'
        AND wiki_consumer_inbox.claim_expires_at <= $5::timestamptz
      RETURNING status, attempts, claimed_by, claim_expires_at
    `, [...Object.values(values), claimedAt, lease]);
    const row = result?.rows?.[0];
    if (row) return toClaimResult(row, true);
    const current = await this.query(`
      SELECT status, attempts, claimed_by, claim_expires_at
      FROM wiki_consumer_inbox
      WHERE consumer = $1 AND event_id = $2 AND effect_key = $3
    `, [values.consumer, values.eventId, values.effectKey]);
    return toClaimResult(current?.rows?.[0], false);
  }

  async completeEffect({ consumer, eventId, effectKey, workerId, now = new Date() } = {}) {
    return this.transitionOwnedEffect({
      consumer,
      eventId,
      effectKey,
      workerId,
      now,
      sql: `
        UPDATE wiki_consumer_inbox
        SET status = 'completed', completed_at = $5::timestamptz,
            claim_expires_at = $5::timestamptz, last_error = '', updated_at = $5::timestamptz
        WHERE consumer = $1 AND event_id = $2 AND effect_key = $3
          AND status = 'processing' AND claimed_by = $4 AND claim_expires_at > $5::timestamptz
        RETURNING status
      `
    });
  }

  async releaseEffect({ consumer, eventId, effectKey, workerId, error, now = new Date() } = {}) {
    const values = normalizeIdentity({ consumer, eventId, effectKey, workerId });
    const releasedAt = normalizeTimestamp(now, "now");
    const result = await this.query(`
      UPDATE wiki_consumer_inbox
      SET claim_expires_at = $5::timestamptz,
          last_error = $6,
          updated_at = $5::timestamptz
      WHERE consumer = $1 AND event_id = $2 AND effect_key = $3
        AND status = 'processing' AND claimed_by = $4 AND claim_expires_at > $5::timestamptz
      RETURNING status
    `, [
      values.consumer,
      values.eventId,
      values.effectKey,
      values.workerId,
      releasedAt,
      String(error?.message || error || "effect failed").slice(0, 2000)
    ]);
    return { applied: Boolean(result?.rows?.length), status: result?.rows?.[0]?.status || "" };
  }

  async transitionOwnedEffect({ consumer, eventId, effectKey, workerId, now, sql }) {
    const values = normalizeIdentity({ consumer, eventId, effectKey, workerId });
    const result = await this.query(sql, [
      values.consumer,
      values.eventId,
      values.effectKey,
      values.workerId,
      normalizeTimestamp(now, "now")
    ]);
    return { applied: Boolean(result?.rows?.length), status: result?.rows?.[0]?.status || "" };
  }
}

function normalizeIdentity({ consumer, eventId, effectKey, workerId }) {
  return {
    consumer: requiredString(consumer, "consumer"),
    eventId: requiredString(eventId, "eventId"),
    effectKey: requiredString(effectKey, "effectKey"),
    workerId: requiredString(workerId, "workerId")
  };
}

function toClaimResult(row, claimed) {
  return {
    claimed,
    status: String(row?.status || ""),
    attempts: Number(row?.attempts || 0),
    claimedBy: String(row?.claimed_by || ""),
    claimExpiresAt: row?.claim_expires_at ? normalizeTimestamp(row.claim_expires_at, "claimExpiresAt") : ""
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

module.exports = { PostgresInboxStore };
