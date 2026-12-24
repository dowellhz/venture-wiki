"use strict";
const { createHash } = require("node:crypto");
const { stableSerialize } = require("./derived-artifact-model.js");
const { Result } = require("./result.js");

function sourceWithoutLintProjection(source) {
  const { lintSourceVersion: _version, lintContentHash: _hash, ...data } = source;
  return data;
}

function sourceRecordVersion(source) {
  return createHash("sha256").update(stableSerialize(sourceWithoutLintProjection(source))).digest("hex");
}

function validateSourceVersions(versions) {
  if (!Array.isArray(versions)) return Result.fail("来源版本列表缺失", { code: "LINT_SOURCE_VERSION_REQUIRED" });
  const byId = new Map();
  for (const item of versions) {
    if (!item || typeof item.id !== "string" || !item.id.trim() || !/^[a-f0-9]{64}$/.test(item.version || "")) {
      return Result.fail("来源版本无效", { code: "LINT_SOURCE_VERSION_REQUIRED" });
    }
    if (byId.has(item.id) && byId.get(item.id) !== item.version) {
      return Result.fail("修复依赖互相冲突的来源版本", { code: "LINT_SOURCE_INPUT_CONFLICT" });
    }
    byId.set(item.id, item.version);
  }
  return Result.ok({ sourceVersions: Array.from(byId, ([id, version]) => ({ id, version })).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0) });
}

function checkSourceVersions(versions, sources) {
  const validated = validateSourceVersions(versions);
  if (!validated.ok) return validated;
  const byId = new Map((sources || []).map(source => [source.id, source]));
  for (const expected of validated.sourceVersions) {
    const current = byId.get(expected.id);
    if (!current || sourceRecordVersion(current) !== expected.version) {
      return Result.fail("修复引用的来源已变化或删除，请重新核验", { code: "LINT_SOURCE_INPUT_CONFLICT" });
    }
  }
  return validated;
}

module.exports = { sourceRecordVersion, sourceWithoutLintProjection, validateSourceVersions, checkSourceVersions };
