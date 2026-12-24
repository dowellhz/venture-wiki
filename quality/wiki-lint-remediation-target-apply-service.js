"use strict";
const { Result } = require("../shared/result.js");

const { applyLintPatchToState } = require("./wiki-lint-patch-applier.js");

function createWikiLintRemediationTargetApplyService({
  readLintApplyTarget = null,
  writeLintApplyTarget = null,
  now = () => new Date().toISOString()
} = {}) {
  return async function applyWikiLintRemediationPatch(patch, context = {}) {
    const plan = context.plan || {};
    const finding = {
      id: plan.findingId || patch?.findingId || "",
      targetType: plan.targetType || patch?.targetType || "",
      targetId: plan.targetId || patch?.targetId || "",
      category: plan.category || patch?.category || ""
    };
    if (typeof readLintApplyTarget === "function" && typeof writeLintApplyTarget === "function" && finding.targetId && finding.targetType) {
      const observed = await readLintApplyTarget({ finding, payload: { actor: context.actor || "wiki.lint" } });
      const targetState = structuredClone(observed);
      const entry = targetState.entries?.find(item => item.id === finding.targetId);
      if (finding.targetType !== "entry" || !Number.isSafeInteger(entry?.entryRevision) || entry.entryRevision < 0) {
        return Result.fail("修复写入需要权威条目版本", { code: "LINT_REPAIR_VERSION_REQUIRED", changed: false });
      }
      const applied = applyLintPatchToState(targetState, patch, { now, requireInputBinding: true });
      if (applied.ok === false) return applied;
      if (applied.changed) {
        const saved = await writeLintApplyTarget({ finding, state: targetState, expectedRevision: entry.entryRevision, expectedSourceVersions: patch.inputBinding.sourceVersions,
          payload: { actor: context.actor || "wiki.lint" } });
        if (saved?.ok !== true) return saved?.ok === false ? saved : Result.fail("修复保存未确认", { code: "LINT_REPAIR_WRITE_UNCERTAIN", changed: false });
        if (Number.isSafeInteger(saved.entryRevision)) entry.entryRevision = saved.entryRevision;
      }
      const mirror = context.state?.entries?.find(item => item.id === finding.targetId);
      if (mirror) Object.assign(mirror, structuredClone(entry));
      return applied;
    }
    return applyLintPatchToState(context.state, patch, { now, requireInputBinding: true });
  };
}

module.exports = {
  createWikiLintRemediationTargetApplyService
};
