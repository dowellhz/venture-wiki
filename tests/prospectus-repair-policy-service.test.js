"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createProspectusRepairController,
  fingerprintProspectusFinding
} = require("../industry-prospectus/prospectus-repair-policy-service.js");
const {
  buildRepairQuality
} = require("../industry-prospectus/prospectus-analysis-remediation-workflow.js");

test("repair controller gives newly discovered fact blockers an independent bounded attempt", () => {
  const controller = createProspectusRepairController();
  const first = finding("revenue_error", "2025年收入为1,130.25亿元");
  const second = finding("inventory_error", "2024年存货为21.61亿元");

  const firstPlan = controller.next(stateWithBlockers([first]));
  const repeated = controller.next(stateWithBlockers([first]));
  const secondPlan = controller.next(stateWithBlockers([second]));

  assert.equal(firstPlan.kind, "fact");
  assert.equal(repeated.kind, "none");
  assert.equal(repeated.reason, "fact_fingerprint_budget_exhausted");
  assert.equal(secondPlan.kind, "fact");
  assert.notEqual(firstPlan.fingerprints[0], secondPlan.fingerprints[0]);
});

test("repair controller separates structural and fact repair budgets", () => {
  const controller = createProspectusRepairController();
  const structural = {
    quality: {
      ok: false,
      reason: "缺少估值结构",
      repairFindings: [{ code: "missing_structured_block:valuation_scenarios" }]
    },
    factAudit: { ok: true, findings: [], blockingFindings: [] }
  };

  const structuralPlan = controller.next(structural);
  const factPlan = controller.next(stateWithBlockers([finding("late_error", "新增错误数字为99亿元")]));
  const repeatedStructure = controller.next(structural);

  assert.equal(structuralPlan.kind, "structure");
  assert.equal(factPlan.kind, "fact");
  assert.equal(repeatedStructure.kind, "none");
  assert.equal(repeatedStructure.reason, "structural_repair_budget_exhausted");
});

test("finding fingerprint is stable for the same localized evidence", () => {
  const value = finding("revenue_error", "2025年收入为1,130.25亿元");
  assert.equal(fingerprintProspectusFinding(value), fingerprintProspectusFinding({ ...value }));
});

test("fact repair quality exposes only findings selected by the repair plan", () => {
  const first = finding("first", "第一个问题");
  const second = finding("second", "第二个问题");
  const quality = buildRepairQuality(stateWithBlockers([first, second]), {
    kind: "fact",
    targetFindings: [second]
  });

  assert.deepEqual(quality.factAudit.blockingFindings.map((item) => item.code), ["second"]);
  assert.deepEqual(quality.factAudit.findings.map((item) => item.code), ["second"]);
});

function stateWithBlockers(blockingFindings) {
  return {
    quality: { ok: false, reason: "事实冲突", repairFindings: [] },
    factAudit: { ok: false, findings: blockingFindings, blockingFindings }
  };
}

function finding(code, reportMatch) {
  return {
    code,
    severity: "high",
    category: "numerical",
    reportMatch,
    evidencePage: 192,
    evidenceMatch: "招股书原文"
  };
}
