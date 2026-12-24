"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeSemanticReviewFindings, validateSemanticReviewCoverage } = require("../quality/wiki-lint-semantic-review-contract.js");
const finding = { id: "f", targetType: "entry", targetId: "e", category: "thin_ceo_profile", message: "缺少履历" };
const item = { findings: normalizeSemanticReviewFindings([finding], "e"), sources: [{ sourceId: "s", text: "Alice 是 CEO，曾任研发经理。" }] };
const decision = { findingId: "f", category: "thin_ceo_profile", status: "resolved", reason: "现有正文包含来源中已披露履历", evidence: [{ sourceId: "s", quote: "Alice 是 CEO，曾任研发经理。" }] };
test("semantic findings require supported categories and exact original target identity", () => {
  for (const bad of [null, {}, [finding, finding], [{ ...finding, targetId: "other" }], [{ ...finding, category: "unknown" }]]) {
    assert.throws(() => normalizeSemanticReviewFindings(bad, "e"), /语义复检/);
  }
});
test("absence of conflict cannot resolve an original semantic finding", () => {
  assert.throws(() => validateSemanticReviewCoverage({ hasConflict: false, conflicts: [] }, item), /全部原问题/);
  assert.doesNotThrow(() => validateSemanticReviewCoverage({ findingReviews: [decision] }, item));
  for (const invalid of [{ ...decision, findingId: "other" }, { ...decision, category: "stale_claim" },
    { ...decision, status: "approved" }, { ...decision, reason: "" }, { ...decision, evidence: [] },
    { ...decision, evidence: [{ sourceId: "other", quote: "Alice" }] }, { ...decision, evidence: [{ sourceId: "s", quote: "Alice 是创始人" }] }]) {
    assert.throws(() => validateSemanticReviewCoverage({ findingReviews: [invalid] }, item), /语义复检/);
  }
  assert.throws(() => validateSemanticReviewCoverage({ findingReviews: [decision, decision] }, item), /全部原问题/);
  for (const status of ["remaining", "insufficient_evidence"]) {
    assert.doesNotThrow(() => validateSemanticReviewCoverage({ findingReviews: [{ ...decision, status, evidence: [] }] }, item));
  }
});

test("model semantic review retains per-finding evidence in durable checkpoints and rejects partial responses", async () => {
  const { createWikiLintAiReviewService } = require("../quality/wiki-lint-ai-review-service.js");
  let checkpoint = {}, calls = 0;
  let response = { entryId: "e", hasConflict: false, conflicts: [], findingReviews: [decision] };
  const context = () => ({ radarBusinessTaskId: "original", modelCallOutputTokenLimit: 256,
    modelCallBudget: { reserve: async () => ({ ok: true, reservationId: "r" }), settle: async () => ({ ok: true }) },
    checkpointData: structuredClone(checkpoint), checkpoint: async patch => { checkpoint = { ...checkpoint, ...structuredClone(patch) }; return { ok: true }; } });
  const service = () => createWikiLintAiReviewService({ getModelConfig: () => ({ apiKey: "test", model: "fixture" }),
    fetchImpl: async (_url, request) => {
      calls++;
      const messages = JSON.parse(request.body).messages;
      assert.match(messages[0].content, /不能用 hasConflict=false/);
      assert.match(messages[0].content, /stale_claim.*时间/);
      assert.deepEqual(JSON.parse(messages[1].content).entries[0].findings, item.findings);
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reviews: [response] }) } }] }) };
    } });
  const input = [{ entryId: "e", entryText: "Alice 是 CEO，曾任研发经理。", findings: [finding], sources: item.sources }];
  const first = await service().reviewCompanyFactConflicts(input, context());
  assert.deepEqual(first[0].findingReviews, [decision]);
  assert.deepEqual(await service().reviewCompanyFactConflicts(input, context()), first);
  assert.equal(calls, 1);
  const goodCheckpoint = structuredClone(checkpoint);
  response = { entryId: "e", hasConflict: false, conflicts: [] };
  input[0].entryText += "补充";
  await assert.rejects(service().reviewCompanyFactConflicts(input, context()), /全部原问题/);
  assert.deepEqual(checkpoint, goodCheckpoint, "invalid response cannot replace confirmed checkpoint");
});
