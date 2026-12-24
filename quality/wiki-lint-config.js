"use strict";

const {
  isRegisteredCandidateKind
} = require("../shared/wiki-lint-candidate-registry.js");

function normalizeLintConfigUpdate(current = {}, payload = {}, defaultAutoApplyKinds = () => []) {
  return {
    ...(current || {}),
    mode: payload.mode === "trust-ai" ? "trust-ai" : "review-first",
    autoApplyKinds: normalizeAutoApplyKinds(payload.autoApplyKinds, defaultAutoApplyKinds),
    remediationEnabled: payload.remediationEnabled === true,
    remediationAutoApply: payload.remediationAutoApply === true
  };
}

function normalizeAutoApplyKinds(value, defaultAutoApplyKinds = () => []) {
  const normalized = Array.isArray(value)
    ? Array.from(new Set(value
      .map((item) => String(item || "").trim())
      .filter((kind) => kind && isRegisteredCandidateKind(kind))))
    : [];
  return normalized.length ? normalized : defaultAutoApplyKinds();
}

module.exports = {
  normalizeLintConfigUpdate,
  normalizeAutoApplyKinds
};
