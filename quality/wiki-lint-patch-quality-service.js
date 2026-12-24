"use strict";

const { comparePatchQuality } = require("./wiki-lint-patch-quality-comparator.js");

const PLACEHOLDER_RE = /(待补充|待核验|未披露|暂无|不详|unknown|n\/a)/i;
const MIN_AUTO_APPLY_EMPTY_SCORE = 0.85;
const MIN_AUTO_APPLY_IMPROVED_SCORE = 0.75;
const MIN_SCALAR_EMPTY_SCORE = 0.7;
const MIN_AUTO_APPLY_DELTA = 0.1;
const FLOAT_EPSILON = 1e-9;
const AUTO_APPLY_PATHS = new Set([
  "summary",
  "sections.公司简介",
  "sections.公司定位",
  "sections.投资领域",
  "sections.CEO",
  "sections.创始团队",
  "sections.核心业务",
  "sections.商业模式",
  "sections.本轮融资",
  "sections.融资历史",
  "sections.财务与经营数据",
  "sections.风险与问题",
  "sections.观点",
  "sections.产品与服务",
  "sections.经营进展",
  "sections.官网",
  "sections.成立时间",
  "sections.总部/所在地",
  "sections.客户/案例"
]);
const SCALAR_EMPTY_FIELD_PATHS = new Set([
  "sections.成立时间",
  "sections.总部/所在地",
  "sections.官网"
]);
const AUTO_APPLY_SCALAR_EMPTY_PATHS = new Set([
  "sections.成立时间",
  "sections.总部/所在地",
  "sections.官网"
]);

function evaluatePatchQuality(patch, plan = {}, researchBundle = {}, entry = {}) {
  const sources = researchBundle.sources || [];
  const sourceRefs = collectSourceRefs(sources);
  const comparison = comparePatchQuality(patch, plan, researchBundle, entry);
  const originalComparison = compareOriginalPatchQuality(patch, plan, researchBundle, entry);
  const failures = [];
  if (!patch?.operations?.length) failures.push("empty-patch");
  if (!sources.length) failures.push("no-research-sources");
  if (patch && patch.confidence < 0.72) failures.push("low-confidence");
  const operations = (patch?.operations || []).map((operation) => evaluateOperation(operation, {
    plan,
    sourceRefs,
    comparison,
    originalComparison
  }));
  failures.push(...operations.flatMap((item) => item.failures));
  const selected = selectAcceptedOperations(operations, plan);
  if (patch?.operations?.length && !selected.length) failures.push("not-improved");
  const uniqueFailures = Array.from(new Set(failures));
  const decision = chooseQualityDecision(uniqueFailures, patch, plan, selected);
  return {
    decision,
    passed: decision === "auto_apply" || decision === "review_required",
    confidence: patch ? patch.confidence : 0,
    failures: uniqueFailures,
    comparison: { ...comparison, original: originalComparison, operationQuality: operations },
    acceptedOperationPaths: selected.map((item) => item.path)
  };
}

function filterPatchByQuality(patch, quality) {
  if (!patch?.operations?.length || !quality?.acceptedOperationPaths?.length) return null;
  const allowed = new Set(quality.acceptedOperationPaths);
  const operations = patch.operations.filter((operation) => allowed.has(operation.path));
  return operations.length ? { ...patch, operations } : null;
}

function evaluateOperation(operation, { plan, sourceRefs, comparison, originalComparison }) {
  const generated = findOperationComparison(comparison, operation.path);
  const original = findOperationComparison(originalComparison, operation.path);
  const failures = [];
  if (!isAllowedPath(operation.path, plan.targetFields || [])) failures.push(`path-not-allowed:${operation.path}`);
  if (!operation.sourceRefs.length) failures.push(`missing-source-ref:${operation.path}`);
  if (operation.sourceRefs.length && !operation.sourceRefs.some((ref) => sourceRefKnown(ref, sourceRefs))) failures.push(`unknown-source-ref:${operation.path}`);
  if (operation.before && normalizeText(operation.before) === normalizeText(operation.after)) failures.push(`no-change:${operation.path}`);
  if (PLACEHOLDER_RE.test(operation.after)) failures.push(`placeholder:${operation.path}`);
  if ((generated.risks || []).some((risk) => risk.startsWith("high:"))) failures.push(`high-risk:${operation.path}`);
  const delta = (generated.score || 0) - (original.score || 0);
  const autoEligible = failures.length === 0 && isAutoEligibleOperation(operation, generated.score || 0, original.score || 0, delta);
  const reviewEligible = failures.length === 0 && !autoEligible && isReviewEligibleOperation(operation, generated.score || 0, delta);
  return {
    path: operation.path,
    generatedScore: generated.score || 0,
    originalScore: original.score || 0,
    delta,
    failures,
    decision: autoEligible ? "auto_apply" : reviewEligible ? "review_required" : "reject"
  };
}

function isAutoEligibleOperation(operation, generatedScore, originalScore, delta) {
  if (!AUTO_APPLY_PATHS.has(operation.path)) return false;
  const before = normalizeText(operation.before);
  if (!before && SCALAR_EMPTY_FIELD_PATHS.has(operation.path)) {
    return AUTO_APPLY_SCALAR_EMPTY_PATHS.has(operation.path)
      && generatedScore >= MIN_SCALAR_EMPTY_SCORE
      && delta + FLOAT_EPSILON >= MIN_AUTO_APPLY_DELTA;
  }
  if (!before && generatedScore >= MIN_AUTO_APPLY_EMPTY_SCORE) return true;
  return generatedScore >= MIN_AUTO_APPLY_IMPROVED_SCORE
    && delta + FLOAT_EPSILON >= MIN_AUTO_APPLY_DELTA
    && generatedScore > originalScore;
}

function isReviewEligibleOperation(operation, generatedScore, delta) {
  const before = normalizeText(operation.before);
  if (!before && SCALAR_EMPTY_FIELD_PATHS.has(operation.path)) {
    return generatedScore >= MIN_SCALAR_EMPTY_SCORE && delta >= 0.05;
  }
  return generatedScore >= 0.75 && delta >= 0.05;
}

function selectAcceptedOperations(operations = [], plan = {}) {
  const auto = operations.filter((item) => item.decision === "auto_apply");
  if (plan.autoApplyPolicy === "quality_gate" && plan.riskLevel !== "high" && auto.length) return auto;
  return operations.filter((item) => item.decision === "auto_apply" || item.decision === "review_required");
}

function chooseQualityDecision(failures, patch, plan = {}, selected = []) {
  if (!patch || patch.confidence < 0.72) return "reject";
  if (!selected.length) return "reject";
  const selectedFailures = failures.filter((failure) => selected.some((item) => failure.endsWith(`:${item.path}`)));
  if (selectedFailures.length) return "reject";
  if (plan.autoApplyPolicy === "quality_gate" && plan.riskLevel !== "high" && selected.every((item) => item.decision === "auto_apply")) return "auto_apply";
  return "review_required";
}

function compareOriginalPatchQuality(patch, plan, researchBundle, entry) {
  if (!patch?.operations?.length) return comparePatchQuality(null, plan, researchBundle, entry);
  return comparePatchQuality({
    ...patch,
    operations: patch.operations.map((operation) => ({
      ...operation,
      before: "",
      after: operation.before || readEntryPath(entry, operation.path)
    })).filter((operation) => operation.after)
  }, plan, researchBundle, { ...entry, summary: "", sections: {} });
}

function findOperationComparison(comparison = {}, path = "") {
  return (comparison.operations || []).find((item) => item.path === path) || { score: 0, risks: [] };
}

function collectSourceRefs(sources = []) {
  const refs = new Set();
  for (const source of sources || []) {
    for (const value of [source.sourceId, source.id, source.url]) {
      const ref = String(value || "").trim();
      if (!ref) continue;
      refs.add(ref);
      const canonical = canonicalizeRef(ref);
      if (canonical) refs.add(canonical);
    }
  }
  return refs;
}

function sourceRefKnown(ref, sourceRefs) {
  const value = String(ref || "").trim();
  return Boolean(value && (sourceRefs.has(value) || sourceRefs.has(canonicalizeRef(value))));
}

function canonicalizeRef(ref) {
  try {
    const url = new URL(String(ref || "").trim());
    const host = url.hostname.replace(/^www\./, "");
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    return `${url.protocol}//${host}${pathname}`;
  } catch {
    return "";
  }
}

function readEntryPath(entry = {}, path = "") {
  if (path === "summary") return entry.summary || "";
  if (path.startsWith("sections.")) return entry.sections?.[path.slice("sections.".length)] || "";
  return "";
}

function isAllowedPath(path, targetFields = []) {
  return Boolean(targetFields.length && targetFields.includes(path));
}

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, "");
}

module.exports = {
  evaluatePatchQuality,
  filterPatchByQuality,
  collectSourceRefs,
  canonicalizeRef,
  AUTO_APPLY_PATHS,
  MIN_AUTO_APPLY_DELTA
};
