"use strict";

const { EventStorePort } = require("../../core/ports/event-store-port.js");
const { withTransaction } = require("../../shared/unit-of-work.js");

class PostgresEventStore extends EventStorePort {
  constructor({ query, withClient = null } = {}) {
    super();
    if (typeof query !== "function") throw new Error("query is required");
    this.query = query;
    this.withClient = typeof withClient === "function" ? withClient : null;
  }

  async loadEvents(aggregateId) {
    const result = await this.query(`
      SELECT aggregate_id, event_type, payload, version, created_at
      FROM wiki_events
      WHERE aggregate_id = $1
      ORDER BY version ASC
    `, [String(aggregateId || "").trim()]);
    return (result?.rows || []).map(toDomainEvent);
  }

  async appendEvents(aggregateId, events = [], expectedVersion = 0) {
    if (this.withClient) {
      return this.withClient((client) => withTransaction(client, (tx) => (
        appendEventsWithQuery(tx.query.bind(tx), aggregateId, events, expectedVersion)
      )));
    }
    return appendEventsWithQuery(this.query, aggregateId, events, expectedVersion);
  }
}

async function appendEventsWithQuery(query, aggregateId, events = [], expectedVersion = 0) {
  const id = String(aggregateId || "").trim();
  if (!id) throw new Error("aggregateId required");
  const versionResult = await query("SELECT COALESCE(MAX(version), 0)::int AS version FROM wiki_events WHERE aggregate_id = $1", [id]);
  const currentVersion = Number(versionResult?.rows?.[0]?.version || 0);
  if (currentVersion !== Number(expectedVersion || 0)) throw new Error("Event stream version conflict");
  let version = currentVersion;
  for (const event of events || []) {
    version += 1;
    await query(`
      INSERT INTO wiki_events (aggregate_id, event_type, payload, version)
      VALUES ($1, $2, $3::jsonb, $4)
    `, [id, event.type || event.eventType || "", JSON.stringify(event.payload || {}), version]);
  }
  return { ok: true, aggregateId: id, appended: (events || []).length, version };
}

function toDomainEvent(row = {}) {
  return {
    aggregateId: row.aggregate_id || "",
    type: row.event_type || "",
    payload: row.payload || {},
    version: Number(row.version || 0),
    createdAt: normalizeTimestamp(row.created_at)
  };
}

function normalizeTimestamp(value) {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

module.exports = { PostgresEventStore };
