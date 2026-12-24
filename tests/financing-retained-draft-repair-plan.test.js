"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildRetainedDraftRepairPlan } = require("../radar-company/financing-retained-draft-repair-plan.js");

test("unclassified approval failure schedules reaudit and never pretends an empty fatal list is a body blocker", () => {
  const plan = buildRetainedDraftRepairPlan({ gate: { blocked: true, fatalCategories: [] }, reason: "audit service unavailable" });
  assert.equal(plan.stage, "gate_reaudit");
  assert.equal(plan.requiresBodyRepair, false);
  assert.equal(plan.blockers[0].code, "approval_result_unclassified");
  assert.equal(plan.blockers[0].reason, "audit service unavailable");
});

test("repair plans retain evidence and distinguish source repair, body repair and entity review", () => {
  const cases = [["source_without_body", "source_evidence"], ["company_generation_incomplete", "body_repair"],
    ["company_identity_mismatch", "entity_review"]];
  for (const [code, stage] of cases) {
    const plan = buildRetainedDraftRepairPlan({ gate: { fatalCategories: [code] },
      quality: { findings: [{ category: code, severity: "high", fieldPath: "sections.公司简介", evidenceRefs: ["s1"] }] } });
    assert.equal(plan.stage, stage);
    assert.deepEqual(plan.blockers[0].evidenceRefs, ["s1"]);
    assert.equal(plan.blockers[0].fieldPath, "sections.公司简介");
  }
});
