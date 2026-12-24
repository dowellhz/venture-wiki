"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresPaperReconciliationStore
} = require("../storage/postgres/industry-paper/postgres-paper-reconciliation-store.js");

test("postgres paper reconciliation store uses guarded stale-state updates", async () => {
  const calls = [];
  const store = createPostgresPaperReconciliationStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/SELECT id, status/u.test(sql)) {
        return { rows: [{ id: "paper_1", status: "analyzing", updated_at: "2026-07-24T00:00:00.000Z" }] };
      }
      return { rows: [{ id: "paper_1" }] };
    }
  });

  const papers = await store.listStalePaperAnalyses({
    statuses: ["analyzing"],
    updatedBefore: "2026-07-24T01:00:00.000Z",
    limit: 20
  });
  const updated = await store.markPaperAnalysisFailed({
    paperId: "paper_1",
    expectedStatuses: ["analyzing"],
    updatedBefore: "2026-07-24T01:00:00.000Z",
    reason: "stale",
    reconciledAt: "2026-07-24T02:00:00.000Z"
  });

  assert.equal(papers[0].id, "paper_1");
  assert.equal(updated.updated, true);
  assert.match(calls[1].sql, /updated_at <= \$3::timestamptz/u);
  assert.match(calls[1].sql, /status = ANY\(\$2::text\[\]\)/u);
  assert.match(calls[1].sql, /failure_reason = \$4::text/u);
  assert.match(calls[1].sql, /jsonb_build_object\('reason', \$4::text/u);
  assert.deepEqual(calls[1].params.slice(0, 2), ["paper_1", ["analyzing"]]);
});
