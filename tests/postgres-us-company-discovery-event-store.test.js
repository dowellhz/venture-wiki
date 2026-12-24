"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresUsCompanyDiscoveryEventStore
} = require("../storage/postgres/us-company/postgres-us-company-discovery-event-store.js");

test("postgres US discovery event store upserts by event identity", async () => {
  const calls = [];
  const store = createPostgresUsCompanyDiscoveryEventStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ data: { id: "event_1", occurrenceCount: 2 }, inserted: true }] };
    }
  });
  const event = {
    id: "event_1",
    eventKey: "key_1",
    status: "discovered",
    companyName: "Acme",
    sourceUrl: "https://example.com/acme",
    normalizedUrl: "https://example.com/acme",
    firstSeenAt: "2026-07-18T00:00:00.000Z",
    lastSeenAt: "2026-07-19T00:00:00.000Z"
  };

  const saved = await store.upsertDiscoveryEvent(event);
  assert.equal(saved.event.occurrenceCount, 2);
  assert.equal(saved.inserted, true);
  assert.match(calls[0].sql, /ON CONFLICT \(event_key\)/);
  assert.match(calls[0].sql, /jsonb_strip_nulls\(EXCLUDED\.data - 'status'\)/);
  assert.equal(calls[0].params[1], "key_1");
});

test("postgres US discovery event metrics expose the discovery funnel", async () => {
  const store = createPostgresUsCompanyDiscoveryEventStore({
    query: async () => ({
      rows: [{
        total: 12,
        discovered: 3,
        extracted: 7,
        rejected: 1,
        failed: 1,
        new_last_24h: 4,
        extracted_last_7d: 8,
        rejected_last_7d: 2
      }]
    })
  });

  assert.deepEqual(await store.readDiscoveryEventMetrics(), {
    latestPublicationAt: "", publishedLast24h: 0,
    total: 12,
    discovered: 3,
    extracted: 7,
    rejected: 1,
    failed: 1,
    newLast24h: 4,
    extractedLast7d: 8,
    rejectedLast7d: 2
  });
});

test("postgres US discovery event claims prioritize fair source coverage and recent accepted yield", async () => {
  const calls = [];
  const store = createPostgresUsCompanyDiscoveryEventStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [] };
    }
  });

  await store.claimDiscoveryEvents({
    limit: 16,
    staleAfterMinutes: 30,
    fairSharePerSource: 2,
    outcomeWindowDays: 30
  });

  assert.match(calls[0].sql, /ROW_NUMBER\(\) OVER/);
  assert.match(calls[0].sql, /acceptance_rate DESC/);
  assert.match(calls[0].sql, /FOR UPDATE OF event SKIP LOCKED/);
  assert.match(calls[0].sql, /processingAttemptId/);
  assert.deepEqual(calls[0].params, [16, 30, 2, 30]);
});

test("postgres US discovery model checkpoint and terminal writes require the claimed owner", async () => {
  const calls = [];
  const store = createPostgresUsCompanyDiscoveryEventStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes("modelExecution")) return { rows: [{ data: {
        eventKey: "event-key",
        modelExecution: { revision: 4 }
      } }] };
      return { rows: [{ data: { status: "failed" } }] };
    }
  });
  const checkpoint = await store.commitDiscoveryEventModelExecution(
    "event-key",
    "attempt-1",
    { version: 1, revision: 3 },
    { expectedRevision: 3 }
  );
  assert.equal(checkpoint.ok, true);
  assert.equal(checkpoint.revision, 4);
  assert.match(calls[0].sql, /status = 'extracting'/);
  assert.match(calls[0].sql, /processingAttemptId/);
  assert.match(calls[0].sql, /modelExecution,revision/);

  await store.updateDiscoveryEventProcessingOwned("event-key", "attempt-1", { status: "failed" });
  assert.match(calls[1].sql, /status = 'extracting'/);
  assert.match(calls[1].sql, /processingAttemptId/);
  assert.deepEqual(calls[1].params.slice(0, 3), ["event-key", "attempt-1", "failed"]);
});

test("postgres US discovery store persists query coverage counters", async () => {
  const calls = [];
  const store = createPostgresUsCompanyDiscoveryEventStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/SELECT ledger\.query_key/.test(sql)) {
        return {
          rows: [{
            query_key: "q1",
            family: "sector",
            run_count: 2,
            result_count: 5,
            data: { resultCount: 0, consecutiveZeroResultRuns: 3 }
          }]
        };
      }
      return { rows: [] };
    }
  });
  const ledger = await store.readDiscoveryQueryLedger();
  assert.equal(ledger[0].queryKey, "q1");
  assert.equal(ledger[0].runCount, 2);
  assert.equal(ledger[0].acceptedEventCount, 0);
  assert.equal(ledger[0].lastResultCount, 0);
  assert.equal(ledger[0].consecutiveZeroResultRuns, 3);
  await store.recordDiscoveryQueryRuns([{
    queryKey: "q1",
    family: "sector",
    queryText: "AI funding",
    resultCount: 3,
    lastRunAt: "2026-07-19T00:00:00.000Z"
  }]);
  assert.match(calls.at(-1).sql, /ON CONFLICT \(query_key\)/);
  assert.match(calls.at(-1).sql, /consecutiveZeroResultRuns/);
});

test("postgres US discovery source health exposes the last operational error", async () => {
  const store = createPostgresUsCompanyDiscoveryEventStore({
    query: async (sql) => /SELECT health\.source_id/.test(sql) ? {
      rows: [{
        source_id: "feed",
        run_count: 3,
        success_count: 0,
        consecutive_failures: 3,
        accepted_event_count: 2,
        rejected_event_count: 8,
        data: { error: "403 Forbidden", httpStatus: 403 }
      }]
    } : { rows: [] }
  });
  const health = await store.readDiscoverySourceHealth();

  assert.equal(health[0].lastError, "403 Forbidden");
  assert.equal(health[0].httpStatus, 403);
  assert.equal(health[0].acceptedEventCount, 2);
  assert.equal(health[0].rejectedEventCount, 8);
});

test("postgres US discovery event processing casts status parameters for JSON persistence", async () => {
  const calls = [];
  const store = createPostgresUsCompanyDiscoveryEventStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ data: { status: "failed" } }] };
    }
  });

  await store.updateDiscoveryEventProcessing("event-key", {
    status: "failed",
    companyName: "",
    lastError: "model timeout"
  });

  assert.match(calls[0].sql, /status = \$2::text/);
  assert.match(calls[0].sql, /jsonb_build_object\('status', \$2::text\)/);
});

test("postgres US discovery identity lookup excludes unresolved heuristic shadows", async () => {
  const calls = [];
  const store = createPostgresUsCompanyDiscoveryEventStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [] };
    }
  });

  await store.readDiscoveryEntityIdentityMatches({ canonicalName: "Acme", websiteDomain: "acme.test" });

  assert.match(calls[0].sql, /status <> 'unresolved'/);
  assert.deepEqual(calls[0].params, ["Acme", "acme.test"]);
});
