"use strict";

const {
  defaultAutoApplyCandidateKinds,
  isRegisteredCandidateKind
} = require("./wiki-lint-candidate-registry.js");

const LEGACY_DEFAULT_AUTO_APPLY_KINDS = Object.freeze([
  "clean_source_text",
  "rebuild_citations",
  "rebuild_company_intro",
  "expire_pending_source"
]);

function defaultAutoApplyKinds() {
  return defaultAutoApplyCandidateKinds();
}

function resolveAutoApplyKinds(configuredKinds) {
  if (!Array.isArray(configuredKinds)) return defaultAutoApplyKinds();
  const normalized = configuredKinds
    .map((item) => String(item || "").trim())
    .filter((kind) => kind && isRegisteredCandidateKind(kind));
  if (sameKindSet(normalized, LEGACY_DEFAULT_AUTO_APPLY_KINDS)) return defaultAutoApplyKinds();
  return normalized;
}

function sameKindSet(left, right) {
  if (left.length !== right.length) return false;
  const values = new Set(left);
  return right.every((kind) => values.has(kind));
}

module.exports = {
  defaultAutoApplyKinds,
  resolveAutoApplyKinds
};
