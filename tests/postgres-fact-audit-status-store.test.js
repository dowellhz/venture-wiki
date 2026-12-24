"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresFactAuditStatusStore } = require("../storage/postgres/quality/postgres-fact-audit-status-store.js");
test("audit status bounds keyset pages and exposes retained results without returning an extra row", async () => {
  const store = createPostgresFactAuditStatusStore({ query: async (sql, values) => {
    assert.deepEqual(values, ["after", 2]);
    assert.match(sql, /record\.task_id='wiki-lint-fact-audit-result-v1:' \|\| \(marker\.value->>'headJobId'\)/);
    assert.match(sql, /AS "retainedRecord"/);
    return { rows: [{ observedAt: "2026-09-29T00:00:00Z", items: [{ entryId: "first" }, { entryId: "second" }] }] };
  } });
  const page = await store.readFactAuditStatusSnapshot({ afterEntryId: "after", limit: 1 });
  assert.deepEqual(page.items, [{ entryId: "first" }]);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextCursor, "first");
  await assert.rejects(store.readFactAuditStatusSnapshot({ limit: 101 }), /Invalid/);
});
test("audit status read failure is not an empty successful page", async () => {
  await assert.rejects(createPostgresFactAuditStatusStore({ query: async () => ({ rows: [] }) }).readFactAuditStatusSnapshot(), /unavailable/);
});
