const { buildLintHealthCounts } = require("../shared/wiki-lint-health.js");
const { createEmptyRemediationSummary } = require("./wiki-lint-remediation-result.js");
const { defaultAutoApplyKinds } = require("../shared/wiki-lint-auto-apply-kinds.js");

function pickLintState(state = {}) {
  return {
    ...(state.lintSnapshot === undefined ? {} : { lintSnapshot: state.lintSnapshot }),
    lintFindings: Array.isArray(state.lintFindings) ? state.lintFindings : [],
    lintExecutions: Array.isArray(state.lintExecutions) ? state.lintExecutions : [],
    lintRuns: Array.isArray(state.lintRuns) ? state.lintRuns : [],
    lintHealth: state.lintHealth || {}
  };
}

function updateLintHealth(state, now) {
  const open = (state.lintFindings || []).filter((finding) => finding.status === "open");
  const awaitingReview = (state.lintFindings || []).filter((finding) => finding.status === "awaiting_review").length;
  const error = open.filter((finding) => finding.severity === "error").length;
  const warn = open.filter((finding) => finding.severity === "warn").length;
  const info = open.filter((finding) => finding.severity === "info").length;
  state.lintHealth = {
    ...buildLintHealthCounts({ open: open.length, error, warn, info, awaitingReview }),
    updatedAt: now()
  };
  return state.lintHealth;
}

function recordLintRun(state, input) {
  const autoApplied = Array.isArray(input.autoApplied) ? input.autoApplied : [];
  const remediation = input.remediation || createEmptyRemediationSummary();
  const summary = {
    open: input.flushed?.open || 0,
    resolved: input.flushed?.resolved || 0,
    notSeen: input.flushed?.notSeen || 0,
    healthScore: input.health?.score ?? 100,
    mode: input.mode || "trust-ai",
    status: input.status || "succeeded",
    reason: input.reason || "",
    findingsCreated: input.findingsCreated || 0,
    autoApplyAttempted: autoApplied.length,
    autoApplySucceeded: autoApplied.filter((item) => item.status === "succeeded").length,
    autoApplySkipped: autoApplied.filter((item) => item.status === "skipped").length,
    autoApplyFailed: autoApplied.filter((item) => item.status === "failed").length,
    remediation,
    errorTypes: countBy(autoApplied.filter((item) => item.status === "failed").map((item) => item.errorType || "unknown")),
    scan: input.scan || null
  };
  const run = {
    id: input.id,
    actor: input.actor || "wiki.lint",
    mode: summary.mode,
    status: summary.status,
    reason: summary.reason,
    startedAt: input.startedAt || "",
    finishedAt: input.finishedAt || "",
    contentFingerprint: input.contentFingerprint || "",
    summary
  };
  state.lintRuns = [run, ...(state.lintRuns || [])].slice(0, 100);
  return run;
}

function countBy(values) {
  return values.reduce((acc, value) => {
    const key = value || "unknown";
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
}

function shouldAutoApply(state, payload = {}) {
  if (payload.autoApply === false) return false;
  if (payload.autoApply === true) return true;
  return getLintMode(state) === "trust-ai";
}

function getLintMode(state) {
  return state.lintConfig?.mode === "review-first" ? "review-first" : "trust-ai";
}

module.exports = {
  pickLintState,
  updateLintHealth,
  recordLintRun,
  countBy,
  defaultAutoApplyKinds,
  shouldAutoApply,
  getLintMode
};
