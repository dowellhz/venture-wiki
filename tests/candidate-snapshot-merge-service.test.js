"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { mergeCandidateSnapshot } = require("../us-company/candidate-snapshot-merge-service.js");
const { shouldEnrichCandidate } = require("../us-company/candidate-workflow-service.js");
const published = { id: "published", nameEn: "Cloverleaf AI", status: "published_new", publishedUsCompanyId: "company1", workflowRevision: 4, sourceUrl: "https://news.example/cloverleaf", updatedAt: "2026-09-13T00:00:00Z" };
const duplicate = { id: "duplicate", nameEn: "Cloverleaf AI", status: "enrichment_pending", enrichmentStatus: "running", sourceUrl: published.sourceUrl, workflowRevision: 0, updatedAt: "2026-09-14T00:00:00Z", sourceMaterials: [{ text: "retained evidence" }] };
test("snapshot merge retains an explicit terminal duplicate while preserving survivor revision", () => {
 const rows = mergeCandidateSnapshot([published, duplicate]);
 assert.equal(rows.length, 2);
 assert.equal(rows.find(x => x.id === "published").workflowRevision, 4);
 const retired = rows.find(x => x.id === "duplicate");
 assert.equal(retired.status, "archived_low_confidence");
 assert.equal(retired.mergedIntoCandidateId, "published");
 assert.equal(retired.workflowRevision, 1);
 assert.deepEqual(retired.sourceMaterials, duplicate.sourceMaterials);
 assert.equal(shouldEnrichCandidate(retired, {}), false);
 const again = mergeCandidateSnapshot(rows);
 assert.equal(again.find(x => x.id === "duplicate").workflowRevision, 1);
});
test("snapshot merge does not retire a different entity sharing a news page or a capacity omission", () => {
 const other = { ...duplicate, id: "other", nameEn: "Different company", sourceUrl: "https://other.example/news" };
 assert.equal(mergeCandidateSnapshot([published, other], [], 1).some(x => x.mergedIntoCandidateId), false);
 const shared = mergeCandidateSnapshot([published, { ...other, sourceUrl: published.sourceUrl }]);
 assert.equal(shared.length, 2);
 assert.equal(shared.some(x => x.mergedIntoCandidateId), false);
});

test("a new source for the same financing event opens one evidence refresh", () => {
  const { startCandidateEnrichment } = require("../us-company/candidate-enrichment-lifecycle.js");
  const current = {
    id: "held", nameEn: "Cloverleaf AI", status: "evidence_pending",
    sourceUrl: "https://example.com/cloverleaf", fundingAmount: "$20 million", fundingRound: "Series A",
    fundingDate: "2026-09-14", discoveredAt: "2026-09-14T00:00:00Z",
    evidenceRetryExhaustedAt: "2026-09-15T00:00:00Z", evidenceRetryCount: 2, enrichmentAttempts: 2
  };
  const incoming = {
    id: "new-evidence", nameEn: current.nameEn, fundingAmount: "$20M", fundingRound: current.fundingRound,
    fundingDate: current.fundingDate, status: "discovered", sourceUrl: "https://techcrunch.com/cloverleaf-financing"
  };
  const merge = (next, previous) => mergeCandidateSnapshot([next], [previous]).find(item => item.id === current.id);
  assert.equal(shouldEnrichCandidate(merge({ ...incoming, sourceUrl: current.sourceUrl }, current)), false);
  assert.equal(merge({ ...incoming, fundingAmount: "$40M" }, current).evidenceRefresh, undefined);
  const refreshed = merge(incoming, current);
  assert.equal(refreshed.evidenceRefresh.sourceUrl, incoming.sourceUrl);
  assert.equal(refreshed.enrichmentAttempts, 2);
  assert.equal(shouldEnrichCandidate(refreshed), true);
  const started = startCandidateEnrichment(refreshed, { now: "2026-09-16T00:00:00Z" });
  assert.equal(started.enrichmentAttempts, 3);
  assert.equal(shouldEnrichCandidate(started), false);
  assert.equal(shouldEnrichCandidate(merge({ ...incoming, sourceUrl: "https://techcrunch.com/another" }, started)), false);
});
