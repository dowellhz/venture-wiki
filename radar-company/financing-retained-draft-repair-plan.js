"use strict";

const SOURCE_CODES = new Set(["source_without_body", "no_evidence_placeholder_source", "company_field_evidence_missing"]);
const { MANUAL_FINANCING_DRAFT_CATEGORIES, RECOVERABLE_FINANCING_DRAFT_CATEGORIES } = require("./financing-draft-recovery-policy.js");

function buildRetainedDraftRepairPlan({ gate = {}, quality = {}, reason = "" } = {}) {
  const fatal = new Set((gate.fatalCategories || []).filter(Boolean));
  const categories = [...new Set([...fatal, ...(gate.categories || []).filter(Boolean)])];
  const findings = Array.isArray(quality.findings) ? quality.findings : [];
  const stage = categories.some((code) => MANUAL_FINANCING_DRAFT_CATEGORIES.has(code)) ? "entity_review"
    : [...fatal].some((code) => SOURCE_CODES.has(code)) ? "source_evidence"
      : [...fatal].some((code) => RECOVERABLE_FINANCING_DRAFT_CATEGORIES.has(code)) ? "body_repair" : "gate_reaudit";
  const codes = fatal.size ? [...fatal] : categories.length ? categories : ["approval_result_unclassified"];
  return { version: 1, stage, nextAction: stage === "entity_review" ? "verify_entity" : stage,
    requiresBodyRepair: ["body_repair", "source_evidence"].includes(stage),
    blockers: codes.map((code) => {
      const finding = findings.find((item) => (item.code || item.category) === code) || {};
      return { code, severity: finding.severity || (fatal.has(code) ? "high" : "unknown"),
        fieldPath: finding.fieldPath || finding.field || "", evidenceRefs: finding.evidenceRefs || finding.sourceIds || [],
        reason: finding.message || finding.reason || reason || "审批结果缺少可定位的阻断依据，需重新审计",
        repairAction: stage };
    }) };
}

module.exports = { buildRetainedDraftRepairPlan };
