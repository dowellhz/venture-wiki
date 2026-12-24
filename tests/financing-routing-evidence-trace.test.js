"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildFinancingRoutingEvidenceTrace } = require("../radar-company/financing-routing-evidence-trace.js");
const { createFinancingPostGenerationRoutingService } = require("../radar-company/financing-post-generation-routing-service.js");

test("routing evidence preserves input revision and independent retry budget with source provenance", () => {
  const candidate = { id: "c1", sourceUrl: "https://example.test/evidence" };
  const input = { candidate, sourceText: "verified source", now: "2026-09-07T00:00:00Z" };
  const first = buildFinancingRoutingEvidenceTrace(input);
  const second = buildFinancingRoutingEvidenceTrace({ ...input, candidate: { ...candidate, entityRoutingReview: first } });
  assert.equal(second.attempts, 2);
  assert.equal(first.inputRevision, second.inputRevision);
  assert.equal(second.sources[0].url, candidate.sourceUrl);
  assert.equal(buildFinancingRoutingEvidenceTrace({ ...input, sourceText: "new evidence" }).attempts, 1);
});

test("routing can verify existing source evidence without requiring an already-generated headquarters field", async () => {
  let candidate = { id: "c1", companyName: "Acme", sourceText: "", sourceUrl: "" };
  let calls = 0;
  const service = createFinancingPostGenerationRoutingService({
    readDraftById: async () => ({ id: "d1", sourceIds: ["s1"], summary: "Preserved draft" }),
    readSourcesByIds: async () => [{ id: "s1", url: "https://example.test/about", text: "Acme 总部位于中国杭州，是一家企业软件服务公司。" }],
    persistCandidate: async (_before, after) => { candidate = after; },
    normalizeCandidate: async (input) => { calls += 1; return { ...input, semanticNormalization: { status: "confirmed" },
      entityRouting: { status: "unknown" } }; },
    appendAuditEvent: async () => {}
  });
  assert.equal((await service.routeRetainedDraftCandidate(candidate, { draftId: "d1" })).disposition, "unknown");
  await service.routeRetainedDraftCandidate(candidate, { draftId: "d1" });
  assert.equal((await service.routeRetainedDraftCandidate(candidate, { draftId: "d1" })).reason, "entity-routing-budget-exhausted");
  assert.equal(calls, 2);
  assert.equal(candidate.sourceText, "");
});

test("production evidence-gap samples are not automatically reclassified from their names", () => {
  const samples = require("./fixtures/financing-routing-inspection-2026-09-07.json").samples;
  const { isGroundedDomesticCandidate, shouldArchiveAsOverseas } = require("../radar-company/financing-candidate-library-routing-service.js");
  for (const sample of samples) {
    assert.equal(isGroundedDomesticCandidate(sample), sample.expectedGroundedDomestic, sample.companyName);
    assert.equal(shouldArchiveAsOverseas(sample), false, sample.companyName);
  }
});
