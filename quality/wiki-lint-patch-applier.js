"use strict";
const { validatePatchInputBinding } = require("./wiki-lint-patch-input-binding.js");
const { Result } = require("../shared/result.js");

const { normalizeEffects } = require("./wiki-lint-remediation-contract.js");
const {
  mapSectionToBasicInfoField,
  refreshCompanyIntro,
  syncCompanyIntroBasicInfo
} = require("./wiki-lint-basic-info-patch-adapter.js");
const { applyEntryPatchOperation } = require("./wiki-lint-entry-patch-writer.js");

function applyLintPatchToState(state = {}, patch = {}, options = {}) {
  const entry = (state.entries || []).find((item) => item?.id === patch.targetId);
  if (!entry) return { ok: false, error: "Entry not found", changed: false, bytesWritten: 0, effects: [] };
  const binding = validatePatchInputBinding(entry, patch, { required: options.requireInputBinding === true, sources: state.sources || [] });
  if (!binding.ok) return { ...binding, changed: false, bytesWritten: 0, effects: [] };
  const candidate = structuredClone(entry);
  const before = JSON.stringify(pickPatchableEntryState(entry));
  const effects = [];
  for (const [index, operation] of (patch.operations || []).entries()) {
    const result = applyOperation(candidate, operation);
    effects.push(...normalizeEffects(result.effects));
    if (!result.ok) return Result.fail(result.error, { changed: false, bytesWritten: 0, effects: [], failedOperationIndex: index });
  }
  const after = JSON.stringify(pickPatchableEntryState(candidate));
  const changed = before !== after;
  if (changed) {
    candidate.updatedAt = options.now ? options.now() : new Date().toISOString();
    Object.assign(entry, candidate);
  }
  return { ok: true, changed, bytesWritten: changed ? Buffer.byteLength(after) : 0, effects };
}

function applyOperation(entry = {}, operation = {}) {
  return applyEntryPatchOperation(entry, operation);
}

function pickPatchableEntryState(entry = {}) {
  return {
    summary: entry.summary || "",
    companyIntro: entry.companyIntro || "",
    sections: entry.sections || {},
    companyIntroData: entry.companyIntroData || {}
  };
}

module.exports = {
  applyLintPatchToState,
  applyOperation,
  pickPatchableEntryState,
  mapSectionToBasicInfoField,
  refreshCompanyIntro,
  syncCompanyIntroBasicInfo
};
