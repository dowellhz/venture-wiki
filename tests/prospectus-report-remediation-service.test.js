"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  runFinalClaimIsolation
} = require("../industry-prospectus/prospectus-report-remediation-service.js");
const { decideProspectusQuality } = require("../industry-prospectus/prospectus-quality-decision-service.js");

test("claim isolation is accepted when only non-blocking structural warnings remain", async () => {
  const claim = "2025年收入为1,130.25亿元。";
  const report = `# 招股书解读\n\n${"完整分析内容。".repeat(500)}\n\n${claim}`;
  const finding = {
    code: "revenue_error",
    severity: "high",
    category: "numerical",
    reportMatch: claim,
    problem: "收入数量级错误"
  };
  const isolationEvents = [];
  const result = await runFinalClaimIsolation({
    initialState: {
      analysisReport: report,
      quality: { ok: false },
      factAudit: { ok: false, findings: [finding], blockingFindings: [finding] }
    }
  }, {
    transformReport: (value) => value,
    inspectQuality: () => ({
      ok: false,
      reason: "未取得外部来源，正文仅使用招股书页码证据",
      findings: [{
        code: "reference_section_missing",
        reason: "未取得外部来源，正文仅使用招股书页码证据",
        severity: "warning"
      }]
    }),
    mergeAudit: (quality, factAudit) => ({ ...quality, factAudit }),
    decideQuality: decideProspectusQuality,
    recordIsolation: async (value, accepted) => { isolationEvents.push({ value, accepted }); }
  });

  assert.equal(result.factAudit.ok, true);
  assert.equal(result.quality.ok, false);
  assert.doesNotMatch(result.analysisReport, /1,130\.25亿元/u);
  assert.equal(isolationEvents[0].accepted, true);
});
