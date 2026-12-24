"use strict";

const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { sourceRecordVersion, checkSourceVersions } = require("../shared/source-record-version.js");
const { Result } = require("../shared/result.js");

function fingerprint(value) {
  return createHash("sha256").update(stableSerialize(value)).digest("hex");
}

// Bind the complete content, including text outside the model prompt's clips.
// Storage revision and presentation-only metadata are deliberately excluded.
function entryInputFingerprint(entry = {}) {
  return fingerprint({ id: entry.id || "", title: entry.title || "",
    summary: entry.summary || "", sections: entry.sections || {},
    companyIntro: entry.companyIntro || "", companyIntroData: entry.companyIntroData || null,
    sourceIds: [...(entry.sourceIds || [])].sort() });
}

function createPatchInputBinding(entry, researchBundle = {}, sources = []) {
  return { version: 2, sourceVersions: sources.map(source => ({ id: source.id, version: sourceRecordVersion(source) })), entryFingerprint: entryInputFingerprint(entry),
    researchFingerprint: fingerprint(researchBundle) };
}

function validatePatchInputBinding(entry, patch, { required = false, sources = [] } = {}) {
  const binding = patch?.inputBinding;
  if (!binding && !required) return Result.ok();
  if (!binding || binding.version !== 2 || !/^[a-f0-9]{64}$/.test(binding.entryFingerprint || "")
      || !/^[a-f0-9]{64}$/.test(binding.researchFingerprint || "")) {
    return Result.fail("补丁缺少有效的生成输入版本，请重新准备修复", { code: "LINT_REPAIR_BINDING_REQUIRED" });
  }
  if (binding.entryFingerprint !== entryInputFingerprint(entry)) {
    return Result.fail("正文或来源关联已变化，请基于当前内容重新准备修复", { code: "LINT_REPAIR_GENERATION_CONFLICT" });
  }
  return checkSourceVersions(binding.sourceVersions, sources);
}

module.exports = { createPatchInputBinding, entryInputFingerprint, validatePatchInputBinding };
