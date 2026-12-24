"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createIndustryResearchDraftReauditRunner,
  emptyIndustryResearchDraftReview,
  isRetryableIndustryResearchAuditReason,
  isSupportedIndustryDraft
} = require("../report/industry-research-draft-reaudit-runner.js");

test("industry draft reaudit runner rejects jobs without a draft id", async () => {
  const runJob = createIndustryResearchDraftReauditRunner();
  const result = await runJob({ job: { payload: {} } });

  assert.equal(result.ok, false);
  assert.match(result.error, /缺少 draftId/);
});

test("industry draft reaudit runner centralizes eligibility and empty-review semantics", () => {
  assert.equal(isSupportedIndustryDraft({ id: "draft_1", type: "行业", researchTemplate: "general" }), true);
  assert.equal(isSupportedIndustryDraft({ id: "draft_2", type: "行业", researchTemplate: "paper_analysis" }), false);
  assert.equal(isRetryableIndustryResearchAuditReason("审计服务不可用，请稍后重试"), true);
  assert.equal(isRetryableIndustryResearchAuditReason("关键事实冲突"), false);
  assert.equal(emptyIndustryResearchDraftReview("").reportIntegrity.skipped, true);
  assert.equal(emptyIndustryResearchDraftReview("已有正文").reportIntegrity.blocking, true);
});
