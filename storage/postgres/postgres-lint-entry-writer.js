"use strict";

function createPostgresLintEntryWriter({ commitLintApplyTarget } = {}) {
  return async function writeLintEntry(entry, { expectedSourceVersions } = {}) {
    const expectedRevision = entry?.entryRevision;
    if (!entry?.id || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
      throw writeError("Lint 扫描缺少权威条目版本", "LINT_REPAIR_VERSION_REQUIRED");
    }
    if (typeof commitLintApplyTarget !== "function") {
      throw writeError("Lint 条件提交不可用", "LINT_REPAIR_VERSION_REQUIRED");
    }
    const result = await commitLintApplyTarget({
      finding: { targetType: "entry", targetId: entry.id },
      state: { entries: [structuredClone(entry)] }, expectedRevision, ...(expectedSourceVersions === undefined ? {} : { expectedSourceVersions })
    });
    if (result?.ok !== true) {
      throw writeError(result?.error || "Lint 条目保存未确认", result?.code || "LINT_REPAIR_WRITE_UNCERTAIN");
    }
    if (!Number.isSafeInteger(result.entryRevision) || result.entryRevision <= expectedRevision) {
      throw writeError("Lint 条目版本递增未确认", "LINT_REPAIR_WRITE_UNCERTAIN");
    }
    entry.entryRevision = result.entryRevision;
    return result;
  };
}

function writeError(message, code) {
  return Object.assign(new Error(message), { code });
}

module.exports = { createPostgresLintEntryWriter };
