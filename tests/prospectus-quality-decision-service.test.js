"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { decideProspectusQuality } = require("../industry-prospectus/prospectus-quality-decision-service.js");
const evaluationCases = require("./fixtures/prospectus-quality-evaluation-cases.js");

const reviewableReport = `# 结论\n\n${"可审核正文与证据。".repeat(180)}`;

test("nonfatal quality gaps remain warnings but unavailable audit blocks publication", () => {
  const decision = decideProspectusQuality({
    report: reviewableReport,
    quality: { ok: false, reason: "缺少核心矛盾", warnings: [] },
    factAudit: { ok: false, blockingFindings: [{ code: "fact_audit_unavailable", problem: "审计服务超时" }] },
    repairExhausted: true
  });

  assert.equal(decision.severity, "fatal");
  assert.equal(decision.approvalBlocked, true);
  assert.equal(decision.counts.fatal, 1);
  assert.equal(decision.counts.warning, 1);
});

test("localized high confidence fact conflicts remain fatal", () => {
  const decision = decideProspectusQuality({
    report: reviewableReport,
    quality: { ok: false, reason: "事实审计未通过" },
    factAudit: { ok: false, blockingFindings: [{ code: "customer_claim", severity: "high", problem: "客户占比与招股书冲突" }] },
    repairExhausted: true
  });

  assert.equal(decision.severity, "fatal");
  assert.equal(decision.approvalBlocked, true);
  assert.equal(decision.blockingFindings[0].code, "customer_claim");
});

test("typed presentation findings remain warnings after repair when fact audit passes", () => {
  const decision = decideProspectusQuality({
    report: reviewableReport,
    quality: {
      ok: false,
      reason: "IPO 栏目偏薄",
      findings: [
        { code: "deep_section_thin", reason: "IPO 栏目偏薄", severity: "warning", blockingAfterRepair: false },
        { code: "valuation_scenarios_incomplete", reason: "估值公式缺失", severity: "repairable", blockingAfterRepair: false }
      ]
    },
    factAudit: { ok: true, blockingFindings: [] },
    repairExhausted: true
  });

  assert.equal(decision.approvalBlocked, false);
  assert.equal(decision.severity, "warning");
  assert.equal(decision.warnings.includes("估值公式缺失"), true);
  assert.equal(decision.warnings.includes("IPO 栏目偏薄"), true);
});

test("offline quality evaluation cases keep publication decisions stable", () => {
  for (const sample of evaluationCases) {
    const decision = decideProspectusQuality(sample.input);
    assert.equal(decision.severity, sample.expectedSeverity, sample.name);
    assert.equal(decision.approvalBlocked, sample.approvalBlocked, sample.name);
    if (sample.generationFailed !== undefined) assert.equal(decision.generationFailed, sample.generationFailed, sample.name);
  }
});
