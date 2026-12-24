"use strict";

const ALLOWED_OPS = new Set(["set", "replace", "append"]);

function normalizePatch(payload = {}, plan = {}) {
  const rawPatch = payload.patch && typeof payload.patch === "object" ? payload.patch : payload;
  const rawOperations = Array.isArray(rawPatch.operations) ? rawPatch.operations : operationsFromFieldCandidate(payload, plan);
  const operations = rawOperations.map((operation) => normalizeOperation(operation, plan)).filter(Boolean);
  if (!operations.length) return null;
  return {
    findingId: String(plan.findingId || rawPatch.findingId || "").trim(),
    targetType: String(plan.targetType || rawPatch.targetType || "entry").trim(),
    targetId: String(plan.targetId || rawPatch.targetId || "").trim(),
    title: String(plan.title || rawPatch.title || "").trim(),
    summary: clipText(rawPatch.summary, 300),
    confidence: normalizeConfidence(readPatchConfidence(payload, rawPatch)),
    operations
  };
}

function rawOperationCount(payload = {}) {
  const rawPatch = payload.patch && typeof payload.patch === "object" ? payload.patch : payload;
  if (Array.isArray(rawPatch.operations)) return rawPatch.operations.length;
  const candidate = normalizeFieldCandidate(payload, {});
  return candidate.status === "candidate" ? 1 : 0;
}

function normalizeOperation(operation = {}, plan = {}) {
  const op = String(operation.op || "").trim();
  const path = normalizePatchPath(operation.path);
  const after = cleanValue(operation.after);
  if (!ALLOWED_OPS.has(op) || !path || !after) return null;
  if (!isAllowedPath(path, plan.targetFields || [])) return null;
  return {
    op,
    path,
    before: cleanValue(operation.before),
    after,
    sourceRefs: normalizeRefs(operation.sourceRefs),
    rationale: clipText(operation.rationale, 500)
  };
}

function normalizePatchPath(value) {
  const path = String(value || "").trim();
  if (path === "/summary") return "summary";
  if (path.startsWith("/sections/")) return `sections.${path.slice("/sections/".length).trim()}`;
  return path;
}

function normalizeEntryForPrompt(entry = {}) {
  return {
    id: entry.id,
    title: entry.title,
    summary: clipText(entry.summary, 1200),
    sections: Object.fromEntries(Object.entries(entry.sections || {}).map(([key, value]) => [key, clipText(value, 800)]))
  };
}

function normalizeRetrievedMaterialsForPrompt(bundle = {}) {
  return (bundle.sources || []).map((source, index) => ({
    materialId: source.sourceId || source.url || `material-${index + 1}`,
    sourceRef: source.sourceId || source.url || "",
    title: source.title,
    url: source.url,
    snippet: clipText(source.text, 1200),
    fieldRelevance: source.query || bundle.category || ""
  })).slice(0, 6);
}

function operationsFromFieldCandidate(payload = {}, plan = {}) {
  const candidate = normalizeFieldCandidate(payload, plan);
  if (candidate.status !== "candidate" || !candidate.after) return [];
  return [{
    op: candidate.operation,
    path: candidate.field,
    before: candidate.before,
    after: candidate.after,
    sourceRefs: candidate.sourceRefs,
    rationale: candidate.reason
  }];
}

function normalizeFieldCandidate(payload = {}, plan = {}) {
  const raw = payload.fieldCandidate && typeof payload.fieldCandidate === "object" ? payload.fieldCandidate : null;
  if (!raw) {
    const patch = payload.patch && typeof payload.patch === "object" ? payload.patch : payload;
    const operation = Array.isArray(patch.operations) ? patch.operations[0] : null;
    if (!operation) return { status: "no_patch", field: normalizeTargetField(plan), operation: "", before: "", after: "", claims: [], sourceRefs: [], reason: "" };
    return {
      status: "candidate",
      field: normalizePatchPath(operation.path) || normalizeTargetField(plan),
      operation: String(operation.op || "").trim(),
      before: cleanValue(operation.before),
      after: cleanValue(operation.after),
      claims: [],
      sourceRefs: normalizeRefs(operation.sourceRefs),
      reason: clipText(operation.rationale, 500)
    };
  }
  const status = String(raw.status || "").trim() === "candidate" ? "candidate" : "no_patch";
  const claims = normalizeClaims(raw.claims);
  const sourceRefs = normalizeRefs(raw.sourceRefs);
  return {
    status,
    field: normalizePatchPath(raw.field) || normalizeTargetField(plan),
    operation: status === "candidate" ? String(raw.operation || "").trim() : "",
    confidence: normalizeConfidence(raw.confidence),
    before: cleanValue(raw.before),
    after: status === "candidate" ? cleanValue(raw.after) : "",
    claims,
    sourceRefs: sourceRefs.length ? sourceRefs : normalizeRefs(claims.map((claim) => claim.sourceRef)),
    reason: clipText(raw.reason, 500)
  };
}

function readPatchConfidence(payload = {}, rawPatch = {}) {
  if (rawPatch.confidence !== undefined) return rawPatch.confidence;
  if (payload.fieldCandidate?.confidence !== undefined) return payload.fieldCandidate.confidence;
  if (payload.qualitySelfCheck?.confidence !== undefined) return payload.qualitySelfCheck.confidence;
  return 0;
}

function isAllowedPath(path, targetFields = []) {
  if (!targetFields.length) return false;
  return targetFields.includes(path);
}

function normalizeTargetField(plan = {}) {
  return String(plan.targetField || (plan.targetFields || [])[0] || "").trim();
}

function readEntryPath(entry = {}, path = "") {
  if (path === "summary") return entry.summary || "";
  if (path.startsWith("sections.")) return entry.sections?.[path.slice("sections.".length)] || "";
  return "";
}

function normalizeClaims(claims = []) {
  return (Array.isArray(claims) ? claims : []).map((claim) => ({
    text: clipText(claim?.text, 300),
    sourceRef: String(claim?.sourceRef || "").trim(),
    quote: clipText(claim?.quote, 500)
  })).filter((claim) => claim.text || claim.quote).slice(0, 8);
}

function normalizeRefs(refs = []) {
  return (Array.isArray(refs) ? refs : [refs]).map((ref) => String(ref || "").trim()).filter(Boolean).slice(0, 8);
}

function cleanValue(value) {
  return String(value || "").replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
}

function normalizeConfidence(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.min(1, parsed));
}

function clipText(value, maxLength) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

module.exports = {
  normalizePatch,
  normalizeFieldCandidate,
  normalizeRetrievedMaterialsForPrompt,
  normalizeEntryForPrompt,
  rawOperationCount,
  normalizePatchPath,
  normalizeTargetField,
  readEntryPath,
  clipText
};
