"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createCompanySimilarityFeedbackService
} = require("../company-similarity/company-similarity-feedback-service.js");

test("similarity feedback service stores a canonical symmetric pair", async () => {
  let saved;
  const service = createCompanySimilarityFeedbackService({
    repository: {
      upsertCompanySimilarityFeedback: async (feedback) => {
        saved = feedback;
        return { ok: true, feedback };
      }
    },
    now: () => "2026-07-18T00:00:00.000Z"
  });

  const result = await service.recordFeedback({
    refType: "wiki_entry",
    entryId: "company_z",
    candidateId: "company_a",
    decision: "same_lane",
    reason: "产品与客户完全重合",
    actor: "admin"
  });

  assert.equal(result.ok, true);
  assert.equal(saved.companyAId, "company_a");
  assert.equal(saved.companyBId, "company_z");
  assert.equal(saved.decision, "same_lane");
});

test("similarity feedback service rejects invalid decisions", async () => {
  const service = createCompanySimilarityFeedbackService({ repository: {} });
  const result = await service.recordFeedback({
    entryId: "company_1",
    candidateId: "company_2",
    decision: "boost"
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /invalid/);
});
