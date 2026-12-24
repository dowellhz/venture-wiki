"use strict";

const { Result } = require("./result.js");

const CANDIDATE_SPECS = Object.freeze({
  clean_source_text: candidateSpec({
    classification: "fix",
    handler: "local",
    effectKind: "source-content-clean",
    conflictGroup: "source-content-write",
    autoApplyMode: "direct",
    autoApplyDefault: true,
    requiresPreview: true,
    targetTypes: ["source"],
    selectionPriority: 1
  }),
  rebuild_citations: candidateSpec({
    classification: "fix",
    handler: "local",
    effectKind: "entry-citations-rebuild",
    conflictGroup: "entry-citations-write",
    autoApplyMode: "direct",
    autoApplyDefault: true,
    requiresPreview: true,
    targetTypes: ["entry"],
    selectionPriority: 3
  }),
  rebuild_company_intro: candidateSpec({
    classification: "fix",
    handler: "local",
    effectKind: "entry-company-intro-rebuild",
    conflictGroup: "entry-content-write",
    autoApplyMode: "direct",
    autoApplyDefault: true,
    requiresPreview: true,
    targetTypes: ["entry"],
    selectionPriority: 2
  }),
  expire_pending_source: candidateSpec({
    classification: "fix",
    handler: "local",
    effectKind: "source-pending-expire",
    conflictGroup: "source-lifecycle-write",
    autoApplyMode: "direct",
    autoApplyDefault: true,
    requiresPreview: true,
    targetTypes: ["source"],
    selectionPriority: 4
  }),
  normalize_section_punctuation: candidateSpec({
    classification: "fix",
    handler: "local",
    effectKind: "entry-section-punctuation-normalize",
    conflictGroup: "entry-content-write",
    autoApplyMode: "direct",
    autoApplyDefault: true,
    requiresPreview: true,
    targetTypes: ["entry"],
    selectionPriority: 0
  }),
  web_research: candidateSpec({
    classification: "dispatch",
    handler: "research",
    effectKind: "targeted-research-dispatch",
    conflictGroup: "dispatch",
    autoApplyMode: "via-research",
    requiresPreview: false,
    validatePayload: validateResearchPayload,
    targetTypes: ["entry", "source"]
  }),
  rebuild_authoritative_relations: candidateSpec({
    classification: "dispatch",
    handler: "relation-command",
    effectKind: "relation-authoritative-rebuild",
    conflictGroup: "relation-projection",
    autoApplyMode: "via-command",
    requiresPreview: false,
    targetTypes: ["entry"]
  }),
  add_content_connection: candidateSpec({
    classification: "dispatch",
    handler: "relation-command",
    effectKind: "relation-content-connection-plan",
    conflictGroup: "relation-projection",
    autoApplyMode: "via-command",
    requiresPreview: false,
    targetTypes: ["entry"]
  }),
  repair_content_relations: candidateSpec({
    classification: "dispatch",
    handler: "relation-command",
    effectKind: "relation-content-repair",
    conflictGroup: "relation-projection",
    autoApplyMode: "via-command",
    requiresPreview: false,
    validatePayload: validateRelationPayload,
    targetTypes: ["entry"]
  })
});

function candidateSpec(spec = {}) {
  return Object.freeze({
    classification: spec.classification,
    handler: spec.handler,
    effectKind: spec.effectKind,
    conflictGroup: spec.conflictGroup,
    autoApplyMode: spec.autoApplyMode,
    autoApplyDefault: spec.autoApplyDefault === true,
    requiresPreview: spec.requiresPreview === true,
    targetTypes: Object.freeze([...(spec.targetTypes || [])]),
    selectionPriority: Number.isFinite(Number(spec.selectionPriority)) ? Number(spec.selectionPriority) : 100,
    validatePayload: spec.validatePayload || validateCommonPayload
  });
}

function getCandidateSpec(kind) {
  return CANDIDATE_SPECS[String(kind || "").trim()] || null;
}

function isRegisteredCandidateKind(kind) {
  return Boolean(getCandidateSpec(kind));
}

function listCandidateKinds(predicate = null) {
  const kinds = Object.keys(CANDIDATE_SPECS);
  return typeof predicate === "function"
    ? kinds.filter((kind) => predicate(CANDIDATE_SPECS[kind], kind))
    : kinds;
}

function defaultAutoApplyCandidateKinds() {
  return listCandidateKinds((spec) => spec.autoApplyDefault);
}

function candidateKindsForHandler(handler) {
  return listCandidateKinds((spec) => spec.handler === handler)
    .sort((left, right) => CANDIDATE_SPECS[left].selectionPriority - CANDIDATE_SPECS[right].selectionPriority);
}

function validateCandidatePayload(kind, payload = {}) {
  const spec = getCandidateSpec(kind);
  if (!spec) {
    return Result.fail(`unknown candidate kind: ${String(kind || "").trim() || "(empty)"}`, {
      issues: [{ path: "kind", reason: "unknown-kind" }]
    });
  }
  const common = normalizePayloadObject(payload);
  if (common.ok === false) return common;
  return spec.validatePayload(common.payload);
}

function normalizePayloadObject(payload) {
  if (payload == null) return Result.ok({ payload: {} });
  if (!isPlainObject(payload)) {
    return Result.fail("candidate payload must be an object", {
      issues: [{ path: "payload", reason: "object-required" }]
    });
  }
  return Result.ok({ payload: { ...payload } });
}

function validateCommonPayload(payload = {}) {
  const issues = [];
  const normalized = { ...payload };
  normalizeOptionalString(normalized, "targetField", issues);
  normalizeOptionalStringArray(normalized, "targetFields", issues, 14);
  normalizeOptionalStringArray(normalized, "sourceRefs", issues, 20);
  normalizeOptionalExpectedVersion(normalized, issues);
  return issues.length
    ? Result.fail("invalid candidate payload", { issues })
    : Result.ok({ payload: normalized });
}

function validateResearchPayload(payload = {}) {
  const common = validateCommonPayload(payload);
  if (common.ok === false) return common;
  const normalized = { ...common.payload };
  const issues = [];
  normalizeOptionalStringArray(normalized, "queries", issues, 3);
  if (Array.isArray(normalized.queries) && normalized.queries.length === 0) delete normalized.queries;
  return issues.length
    ? Result.fail("invalid research candidate payload", { issues })
    : Result.ok({ payload: normalized });
}

function validateRelationPayload(payload = {}) {
  const common = validateCommonPayload(payload);
  if (common.ok === false) return common;
  const normalized = { ...common.payload };
  const issues = [];
  normalizeOptionalStringArray(normalized, "relationIds", issues, 100);
  return issues.length
    ? Result.fail("invalid relation candidate payload", { issues })
    : Result.ok({ payload: normalized });
}

function normalizeOptionalString(object, key, issues) {
  if (object[key] == null) return;
  if (typeof object[key] !== "string") {
    issues.push({ path: `payload.${key}`, reason: "string-required" });
    return;
  }
  const normalized = object[key].trim();
  if (normalized) object[key] = normalized;
  else delete object[key];
}

function normalizeOptionalStringArray(object, key, issues, maxItems) {
  if (object[key] == null) return;
  if (!Array.isArray(object[key])) {
    issues.push({ path: `payload.${key}`, reason: "string-array-required" });
    return;
  }
  const values = object[key]
    .map((item) => typeof item === "string" ? item.trim() : "")
    .filter(Boolean);
  if (values.length !== object[key].length) {
    issues.push({ path: `payload.${key}`, reason: "non-empty-strings-required" });
    return;
  }
  if (values.length > maxItems) {
    issues.push({ path: `payload.${key}`, reason: `max-${maxItems}` });
    return;
  }
  object[key] = Array.from(new Set(values));
}

function normalizeOptionalExpectedVersion(object, issues) {
  if (object.expectedVersion == null) return;
  const value = Number(object.expectedVersion);
  if (!Number.isInteger(value) || value < 0) {
    issues.push({ path: "payload.expectedVersion", reason: "non-negative-integer-required" });
    return;
  }
  object.expectedVersion = value;
}

function compileCandidateEffect(finding = {}, candidate = {}) {
  const spec = getCandidateSpec(candidate.kind);
  if (!spec) return Result.fail(`unknown candidate kind: ${candidate.kind || ""}`);
  const validation = validateCandidatePayload(candidate.kind, candidate.payload || {});
  if (validation.ok === false) return validation;
  const targetType = String(finding.targetType || "").trim();
  if (spec.targetTypes.length && !spec.targetTypes.includes(targetType)) {
    return Result.fail(`candidate ${candidate.kind} does not support target type: ${targetType || "(empty)"}`, {
      issues: [{ path: "targetType", reason: "unsupported-target-type" }]
    });
  }
  const effect = {
    kind: spec.effectKind,
    candidateKind: candidate.kind,
    classification: spec.classification,
    handler: spec.handler,
    targetType,
    targetId: String(finding.targetId || "").trim(),
    candidateId: String(candidate.id || "").trim(),
    label: String(candidate.label || candidate.kind || "").trim(),
    payload: validation.payload
  };
  if (validation.payload.expectedVersion != null) {
    effect.preconditions = { expectedVersion: validation.payload.expectedVersion };
  }
  return Result.ok({ effect });
}

function resolveCandidateExecutionConflicts(items = []) {
  const selected = [];
  const rejected = [];
  const occupied = new Map();
  for (const item of items) {
    const spec = getCandidateSpec(item?.candidate?.kind);
    if (!spec) {
      rejected.push({ ...item, reason: "unknown-kind", conflictWith: "" });
      continue;
    }
    if (spec.classification !== "fix" || spec.conflictGroup === "dispatch") {
      selected.push(item);
      continue;
    }
    const key = [
      String(item?.finding?.targetType || ""),
      String(item?.finding?.targetId || ""),
      spec.conflictGroup
    ].join(":");
    const keeper = occupied.get(key);
    if (!keeper) {
      occupied.set(key, item);
      selected.push(item);
      continue;
    }
    rejected.push({
      ...item,
      reason: "target-conflict",
      conflictGroup: spec.conflictGroup,
      conflictWith: keeper.candidate?.id || ""
    });
  }
  return { selected, rejected };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

module.exports = {
  CANDIDATE_SPECS,
  getCandidateSpec,
  isRegisteredCandidateKind,
  listCandidateKinds,
  defaultAutoApplyCandidateKinds,
  candidateKindsForHandler,
  validateCandidatePayload,
  compileCandidateEffect,
  resolveCandidateExecutionConflicts
};
