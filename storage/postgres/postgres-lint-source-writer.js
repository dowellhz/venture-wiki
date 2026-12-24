"use strict";

const { sourceRecordVersion: lintSourceVersion, sourceWithoutLintProjection } = require("../../shared/source-record-version.js");

function createPostgresLintSourceWriter({ commitLintApplyTarget } = {}) {
  return async function writeLintSource(source) {
    const expectedSourceVersion = source?.lintSourceVersion;
    if (!source?.id || !/^[a-f0-9]{64}$/.test(expectedSourceVersion || "") || typeof commitLintApplyTarget !== "function") {
      throw Object.assign(new Error("Lint 来源缺少版本或条件存储"), { code: "LINT_SOURCE_VERSION_REQUIRED" });
    }
    const result = await commitLintApplyTarget({ finding: { targetType: "source", targetId: source.id },
      state: { sources: [structuredClone(source)] }, expectedSourceVersion });
    if (result?.ok !== true || !/^[a-f0-9]{64}$/.test(result.sourceVersion || "")) {
      throw Object.assign(new Error(result?.error || "Lint 来源保存未确认"), { code: result?.code || "LINT_SOURCE_WRITE_UNCERTAIN" });
    }
    source.lintSourceVersion = result.sourceVersion;
    return result;
  };
}

module.exports = { createPostgresLintSourceWriter, lintSourceVersion, sourceWithoutLintProjection };
