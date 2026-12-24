"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRemediationStatusStore } = require("../storage/postgres/quality/postgres-remediation-status-store.js");
test("repair observations use bounded keyset pages and retain exception errors outside result JSON", async () => {
  let calls = 0;
  const store = createPostgresRemediationStatusStore({ query: async (sql, params) => {
    calls++; assert.deepEqual(params, ["a", 2]);
    assert.match(sql, /job.error/); assert.match(sql, /wiki_lint_executions/); assert.match(sql, /LIMIT 17/);
    assert.match(sql, /entry.id=finding.target_id/);
    assert.match(sql, /finding.target_type='entry'/);
    assert.match(sql, /finding.data->>'targetId'=finding.target_id/);
    return { rows: [{ observedAt: "2026-09-29T00:00:00Z", enabled: true, items: [{ findingId: "b" }, { findingId: "c" }] }] };
  } });
  const page = await store.readRemediationStatusSnapshot({ afterFindingId: "a", limit: 1 });
  assert.deepEqual(page.items, [{ findingId: "b" }]); assert.equal(page.nextCursor, "b"); assert.equal(page.hasMore, true);
  await assert.rejects(store.readRemediationStatusSnapshot({ limit: 21 }), /Invalid/); assert.equal(calls, 1);
});
test("failed status reads never manufacture an empty healthy page", async () => {
  const store = createPostgresRemediationStatusStore({ query: async () => ({ rows: [] }) });
  await assert.rejects(store.readRemediationStatusSnapshot(), /unavailable/);
});
