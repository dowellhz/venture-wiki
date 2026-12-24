"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createPostgresAuditStore } = require("../storage/postgres/postgres-audit-core.js");

test("postgres audit store can append through the caller transaction", async () => {
  const calls = [];
  const client = {
    query: async (sql, params) => {
      calls.push({ sql: String(sql || ""), params });
      return { rows: [] };
    }
  };
  const store = createPostgresAuditStore({
    query: async () => { throw new Error("global query must not be used"); },
    dateOrNull: (value) => value
  });

  const result = await store.recordAuditEventWithClient(client, {
    id: "audit_1",
    type: "draft.approve",
    at: "2026-10-05T00:00:00.000Z",
    detail: { draftId: "draft_1" }
  });

  assert.equal(result.ok, true);
  assert.match(calls[0].sql, /INSERT INTO wiki_audit_events/);
  assert.deepEqual(calls[0].params, [
    "audit_1",
    "draft.approve",
    "2026-10-05T00:00:00.000Z",
    JSON.stringify({ draftId: "draft_1" })
  ]);
});

test("postgres audit store filters token details by days", async () => {
  const calls = [];
  const store = createPostgresAuditStore({
    query: async (sql, params) => {
      calls.push({ sql: String(sql || ""), params });
      return { rows: [] };
    }
  });

  await store.readTokenUsageAuditEvents({ days: 7 });

  assert.match(calls[0].sql, /make_interval/);
  assert.deepEqual(calls[0].params, [7]);
});

test("postgres audit store reads historical token totals from the retention-independent ledger", async () => {
  const store = createPostgresAuditStore({
    query: async (sql) => {
      assert.match(String(sql || ""), /FROM wiki_token_usage_totals/);
      assert.doesNotMatch(String(sql || ""), /FROM wiki_audit_events/);
      return { rows: [{
        type: "问答",
        operation: "qa",
        input_tokens: "100",
        output_tokens: "50",
        total_tokens: "150",
        calls: "12"
      }] };
    }
  });

  assert.deepEqual(await store.readTokenUsageGrandTotals(), [{
    type: "问答",
    operation: "qa",
    inputTokens: 100,
    outputTokens: 50,
    totalTokens: 150,
    calls: 12
  }]);
  assert.deepEqual(await store.readTokenUsageAuditAggregates(), [{
    type: "问答",
    operation: "qa",
    inputTokens: 100,
    outputTokens: 50,
    totalTokens: 150,
    calls: 12
  }]);
});

test("postgres audit store reads period token usage from the durable hourly ledger", async () => {
  let capturedParams = null;
  const store = createPostgresAuditStore({
    query: async (sql, params) => {
      assert.match(String(sql || ""), /FROM wiki_token_usage_hourly/);
      assert.doesNotMatch(String(sql || ""), /FROM wiki_audit_events/);
      capturedParams = params;
      return { rows: [{
        event_at: "2026-07-15T01:30:00.000Z",
        domain: "联网检索",
        operation: "web_search",
        input_tokens: "20",
        output_tokens: "10",
        total_tokens: "30",
        calls: "4"
      }] };
    }
  });

  assert.deepEqual(await store.readTokenUsagePeriodAggregates({ days: 7 }), [{
    at: "2026-07-15T01:30:00.000Z",
    domain: "联网检索",
    type: "联网检索",
    operation: "web_search",
    inputTokens: 20,
    outputTokens: 10,
    totalTokens: 30,
    calls: 4
  }]);
  assert.deepEqual(capturedParams, [7]);
});

test("postgres audit store reports incomplete hourly ledger coverage", async () => {
  const store = createPostgresAuditStore({
    query: async (sql, params) => {
      assert.match(String(sql || ""), /MIN\(bucket_start\)/);
      assert.deepEqual(params, [7]);
      return { rows: [{
        starts_at: "2026-08-04T04:00:00.000Z",
        requested_from: "2026-08-01T00:00:00.000Z"
      }] };
    }
  });

  assert.deepEqual(await store.readTokenUsagePeriodCoverage({ days: 7 }), {
    startsAt: "2026-08-04T04:00:00.000Z",
    requestedFrom: "2026-08-01T00:00:00.000Z",
    complete: false
  });
});
