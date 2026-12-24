"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresMcpResearchStore } = require("../storage/postgres/mcp/postgres-mcp-research-store.js");

test("catalog parameterizes user filters, escapes wildcard search and requires published records", async () => {
  const calls = [];
  const store = createPostgresMcpResearchStore({ query: async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; } });
  await store.list({ query: "a%_'", after: "entry:a", limit: 10, reports: true });
  const { sql, params } = calls[0];
  assert.match(sql, /wiki_entries WHERE status = \$1/);
  assert.match(sql, /wiki_us_companies WHERE status = \$1/);
  assert.match(sql, /resource_id COLLATE "C" > \$5/);
  assert.doesNotMatch(sql, /a%_'/);
  assert.equal(params[0], "已发布");
  assert.equal(params[1], "%a\\%\\_'%");
  assert.equal(params[5], 11);
  assert.equal(params[6], true);
});

test("evidence query checks published parent and source membership in both libraries", async () => {
  const calls = [];
  const store = createPostgresMcpResearchStore({ query: async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; } });
  await store.evidence("entry", "a", 10);
  await store.evidence("us_company", "b", 10);
  assert.match(calls[0].sql, /e.data->'sourceIds' \? s.id/);
  assert.match(calls[1].sql, /s.company_id = e.id/);
  for (const call of calls) assert.match(call.sql, /e.status = \$1/);
});

test("financing list and aggregate share projection and date filters without ingestion-date fallback", async () => {
  const calls = [];
  const store = createPostgresMcpResearchStore({ query: async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; } });
  const input = { start_date: "2026-09-01", end_date: "2026-09-20", library: "us_company" };
  await store.events(input); await store.aggregate(input);
  for (const call of calls) {
    assert.match(call.sql, /fundingProjection,formattedSections,融资历史,rounds/);
    assert.match(call.sql, /e.value->>'type' = 'financing_round'/);
    assert.match(call.sql, /event->>'date' >= \$2 AND event->>'date' <= \$3/);
    assert.doesNotMatch(call.sql, /created_at|ingested|wiki_drafts|radar_candidates/);
    assert.deepEqual(call.params.slice(0, 4), ["已发布", input.start_date, input.end_date, input.library]);
  }
});
