"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarStore } = require("../storage/postgres/postgres-radar-store.js");

test("status exposes artifact evidence separately from candidate outcome counters", async () => {
  const store = createPostgresRadarStore({ query: async sql => {
    assert.match(sql, /EXISTS \(SELECT 1 FROM wiki_drafts/);
    assert.match(sql, /entry.entry_type='公司' AND entry.status='已发布'/);
    assert.match(sql, /statement_timestamp\(\)/);
    return { rows: [{ total_candidates: "10", published: "4", observed_at: "observed",
      candidates_with_draft_record: "2", missing_draft_references: "1",
      candidates_with_published_company: "3", unverified_company_references: "2",
      published_without_linked_company: "1", failed_with_draft_record: "1" }] };
  } });
  const metrics = await store.readFinancingRadarStatusMetrics();
  assert.equal(metrics.published, 4);
  assert.deepEqual(metrics.artifacts, { scope: "current-candidate-links", observedAt: "observed",
    candidatesWithDraftRecord: 2, missingDraftReferences: 1, candidatesWithPublishedCompany: 3,
    unverifiedCompanyReferences: 2, publishedWithoutLinkedCompany: 1, failedWithDraftRecord: 1 });
});
