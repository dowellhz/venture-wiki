"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresManualEvidenceReviewStore } = require("../storage/postgres/radar/postgres-manual-evidence-review-store.js");
test("review reads candidate and ledger in one bounded parameterized statement without acquiring ownership", async () => {
  let calls = 0;
  const store = createPostgresManualEvidenceReviewStore({ query: async (sql, values) => {
    calls++; assert.match(sql, /^SELECT/); assert.match(sql, /LEFT JOIN wiki_pipeline_stage_checkpoints/);
    assert.match(sql, /LIMIT 2/); assert.doesNotMatch(sql, /FOR UPDATE|INSERT|DELETE|\bUPDATE\b/);
    assert.deepEqual(values, ["id'", "radar-model-budget-v1", "radar-evidence-source-v1"]); return { rows: [{ candidate_id: "id'" }] };
  } });
  assert.equal((await store.readManualEvidenceRecoveryReview("id'"))[0].candidate_id, "id'"); assert.equal(calls, 1);
});
