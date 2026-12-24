"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  assessProspectusReviewDisposition,
  resolveActiveFactAudit,
  shouldAttemptProspectusRepair
} = require("../industry-prospectus/prospectus-review-disposition-service.js");
const { isolateProspectusFactFindings } = require("../industry-prospectus/prospectus-finding-isolation-service.js");

test("review disposition downgrades exhausted nonfatal gaps to publication warnings", () => {
  const result = assessProspectusReviewDisposition({
    report: `# 结论\n\n${"可供人工审核的正文。".repeat(160)}`,
    quality: { ok: false, reason: "缺少核心矛盾", warnings: [] },
    factAudit: { ok: true, findings: [], blockingFindings: [] }
  });

  assert.equal(result.status, "warning");
  assert.equal(result.draftable, true);
  assert.equal(result.approvalBlocked, false);
  assert.deepEqual(result.blockingReasons, []);
  assert.deepEqual(result.warnings, ["缺少核心矛盾"]);
});

test("manual removal clears only an exactly located non-systemic audit blocker", () => {
  const localized = resolveActiveFactAudit({
    ok: false,
    blockingFindings: [{ code: "customer_claim", reportMatch: "客户A贡献收入九成" }]
  }, "该公司存在客户集中风险。");
  const systemic = resolveActiveFactAudit({
    ok: false,
    blockingFindings: [{ code: "fact_audit_unavailable", reportMatch: "整份报告" }]
  }, "已人工编辑的报告");

  assert.equal(localized.ok, true);
  assert.deepEqual(localized.blockingFindings, []);
  assert.equal(systemic.ok, false);
  assert.equal(systemic.blockingFindings.length, 1);
});

test("claim isolation treats a null audit as a safe non-isolatable result", () => {
  const result = isolateProspectusFactFindings("完整报告正文", null);

  assert.equal(result.ok, false);
  assert.match(result.reason, /没有可隔离/u);
});

test("content repair is skipped for audit infrastructure and dossier failures", () => {
  assert.equal(shouldAttemptProspectusRepair({
    quality: { reason: "事实审计未通过" },
    factAudit: { blockingFindings: [{ code: "fact_audit_unavailable" }] }
  }), false);
  assert.equal(shouldAttemptProspectusRepair({ quality: { reason: "结构化尽调档案为降级结果" } }), false);
  assert.equal(shouldAttemptProspectusRepair({ quality: { reason: "缺少核心矛盾" } }), false);
  assert.equal(shouldAttemptProspectusRepair({ quality: { reason: "缺少尽调栏目", repairFindings: [{ code: "missing_structured_block:peer_matrix" }] } }), true);
});
