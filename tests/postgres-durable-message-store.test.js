"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  InboxStorePort,
  OutboxStorePort
} = require("../core/ports/durable-message-store-port.js");
const {
  PostgresOutboxStore
} = require("../storage/postgres/workflow/postgres-outbox-store.js");
const {
  PostgresInboxStore
} = require("../storage/postgres/workflow/postgres-inbox-store.js");

test("workflow migration creates separate durable outbox and consumer inbox tables", () => {
  const sql = fs.readFileSync(path.join(
    __dirname,
    "../sql/migrations/202610050001_workflow_outbox_inbox.sql"
  ), "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS wiki_outbox_events/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS wiki_consumer_inbox/);
  assert.match(sql, /PRIMARY KEY \(consumer, event_id, effect_key\)/);
  assert.match(sql, /WHERE status IN \('pending', 'dispatching'\)/);
  assert.doesNotMatch(sql, /(?:UPDATE|ALTER TABLE)\s+wiki_events/i);
});

test("outbox appends a versioned domain event idempotently", async () => {
  const calls = [];
  const store = new PostgresOutboxStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ event_id: "evt_1" }] };
    },
    withClient: async () => {}
  });

  assert.ok(store instanceof OutboxStorePort);
  assert.deepEqual(await store.appendEvent(eventFixture()), { appended: true, eventId: "evt_1" });
  assert.match(calls[0].sql, /ON CONFLICT \(event_id\) DO NOTHING/);
  assert.deepEqual(calls[0].params.slice(0, 5), [
    "evt_1", "entry.published.v1", "entry", "entry_1", 3
  ]);
});

test("outbox can append through the caller transaction client", async () => {
  let rootCalls = 0;
  const transactionCalls = [];
  const store = new PostgresOutboxStore({
    query: async () => { rootCalls += 1; return { rows: [] }; },
    withClient: async () => {}
  });

  const result = await store.appendEventWithClient({
    query: async (sql, params) => {
      transactionCalls.push({ sql, params });
      return { rows: [{ event_id: "evt_1" }] };
    }
  }, eventFixture());

  assert.deepEqual(result, { appended: true, eventId: "evt_1" });
  assert.equal(rootCalls, 0);
  assert.equal(transactionCalls.length, 1);
});

test("outbox claims events with row locks and maps delivery metadata", async () => {
  const calls = [];
  const client = {
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/RETURNING event\.\*/.test(sql)) return { rows: [outboxRow()] };
      return { rows: [] };
    }
  };
  const store = new PostgresOutboxStore({
    query: client.query,
    withClient: async (fn) => fn(client)
  });
  const events = await store.claimEvents({
    workerId: "dispatcher-1",
    limit: 10,
    leaseMs: 20_000,
    now: "2026-10-05T00:00:00.000Z"
  });

  assert.equal(events[0].event.eventId, "evt_1");
  assert.equal(events[0].delivery.attempts, 1);
  assert.match(calls.map((call) => call.sql).join("\n"), /FOR UPDATE SKIP LOCKED/);
  assert.match(calls.map((call) => call.sql).join("\n"), /status = 'dispatching'/);
  assert.deepEqual(calls.find((call) => /RETURNING event\.\*/.test(call.sql)).params, [
    "2026-10-05T00:00:00.000Z", 10, "dispatcher-1", 20_000
  ]);
});

test("outbox terminal updates require a live matching claim owner", async () => {
  const calls = [];
  const store = new PostgresOutboxStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ event_id: "evt_1", status: "dead_letter" }] };
    },
    withClient: async () => {}
  });
  const delivered = await store.markDelivered({
    eventId: "evt_1", workerId: "dispatcher-1", deliveredAt: "2026-10-05T00:00:10Z"
  });
  const failed = await store.markFailed({
    eventId: "evt_1",
    workerId: "dispatcher-1",
    error: new Error("subscriber unavailable"),
    retryAt: "2026-10-05T00:01:00Z",
    deadLetter: true,
    now: "2026-10-05T00:00:20Z"
  });

  assert.equal(delivered.applied, true);
  assert.equal(failed.status, "dead_letter");
  for (const call of calls) {
    assert.match(call.sql, /claimed_by = \$2/);
    assert.match(call.sql, /claim_expires_at > \$3::timestamptz/);
  }
});

test("outbox delivery health reports lag, retries and dead letters", async () => {
  const calls = [];
  const store = new PostgresOutboxStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{
        pending_count: 3,
        dispatching_count: 2,
        dead_letter_count: 1,
        max_attempts: 4,
        oldest_undelivered_age_ms: "12500"
      }] };
    },
    withClient: async () => {}
  });

  const health = await store.readDeliveryHealth({ now: "2026-10-05T00:00:30Z" });

  assert.deepEqual(health, {
    pending: 3,
    dispatching: 2,
    deadLetter: 1,
    maxAttempts: 4,
    oldestUndeliveredAgeMs: 12500
  });
  assert.match(calls[0].sql, /FILTER \(WHERE status = 'dead_letter'\)/);
  assert.match(calls[0].sql, /oldest_undelivered_age_ms/);
  assert.deepEqual(calls[0].params, ["2026-10-05T00:00:30.000Z"]);
});

test("inbox atomically claims a new or expired effect", async () => {
  const calls = [];
  const store = new PostgresInboxStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{
        status: "processing",
        attempts: 1,
        claimed_by: "consumer-worker-1",
        claim_expires_at: new Date("2026-10-05T00:00:30Z")
      }] };
    }
  });

  assert.ok(store instanceof InboxStorePort);
  const result = await store.claimEffect({
    consumer: "search-index",
    eventId: "evt_1",
    effectKey: "entry_1:revision_3",
    workerId: "consumer-worker-1",
    leaseMs: 30_000,
    now: "2026-10-05T00:00:00Z"
  });
  assert.equal(result.claimed, true);
  assert.match(calls[0].sql, /ON CONFLICT \(consumer, event_id, effect_key\) DO UPDATE/);
  assert.match(calls[0].sql, /claim_expires_at <= \$5::timestamptz/);
});

test("inbox reports an already completed effect without reclaiming it", async () => {
  let calls = 0;
  const store = new PostgresInboxStore({
    query: async () => {
      calls += 1;
      if (calls === 1) return { rows: [] };
      return { rows: [{ status: "completed", attempts: 1, claimed_by: "old-worker" }] };
    }
  });
  const result = await store.claimEffect({
    consumer: "search-index",
    eventId: "evt_1",
    effectKey: "entry_1:revision_3",
    workerId: "consumer-worker-2"
  });

  assert.deepEqual(result, {
    claimed: false,
    status: "completed",
    attempts: 1,
    claimedBy: "old-worker",
    claimExpiresAt: ""
  });
});

test("inbox completion and release reject stale or foreign workers in SQL", async () => {
  const calls = [];
  const store = new PostgresInboxStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ status: /completed_at/.test(sql) ? "completed" : "processing" }] };
    }
  });
  const identity = {
    consumer: "search-index",
    eventId: "evt_1",
    effectKey: "entry_1:revision_3",
    workerId: "consumer-worker-1",
    now: "2026-10-05T00:00:10Z"
  };
  assert.equal((await store.completeEffect(identity)).applied, true);
  assert.equal((await store.releaseEffect({ ...identity, error: "network" })).applied, true);
  for (const call of calls) {
    assert.match(call.sql, /claimed_by = \$4/);
    assert.match(call.sql, /claim_expires_at > \$5::timestamptz/);
  }
});

function eventFixture() {
  return {
    eventId: "evt_1",
    eventType: "entry.published.v1",
    aggregateType: "entry",
    aggregateId: "entry_1",
    aggregateRevision: 3,
    occurredAt: "2026-10-05T00:00:00Z",
    correlationId: "run_1",
    causationId: "cmd_1",
    producer: "knowledge-entry",
    payload: { versionId: "version_3" }
  };
}

function outboxRow() {
  return {
    event_id: "evt_1",
    event_type: "entry.published.v1",
    aggregate_type: "entry",
    aggregate_id: "entry_1",
    aggregate_revision: 3,
    occurred_at: new Date("2026-10-05T00:00:00Z"),
    correlation_id: "run_1",
    causation_id: "cmd_1",
    producer: "knowledge-entry",
    payload: { versionId: "version_3" },
    attempts: 1,
    claimed_by: "dispatcher-1",
    claim_expires_at: new Date("2026-10-05T00:00:20Z")
  };
}
