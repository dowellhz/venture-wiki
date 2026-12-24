"use strict";
const { confirmRemediationDispatchPersistence } = require("./wiki-lint-remediation-routing-service.js");

const { applyRemediationFindingUpdates } = require("./wiki-lint-remediation-runner.js");

async function prepareStoredRemediationPatch({
  payload = {},
  executionContext = {},
  read = async () => ({}),
  readTarget = null,
  write = async () => {},
  remediationService = null,
  auditRecord = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const findingId = String(payload.findingId || "").trim();
  if (!findingId) return { ok: false, error: "findingId is required" };
  if (!remediationService?.remediateFindings) return { ok: false, error: "remediationService is not configured" };
  const state = await read();
  const finding = (state.lintFindings || []).find((item) => item.id === findingId);
  if (!finding) return { ok: false, error: "Finding not found", state };
  if (finding.status === "resolved") return { ok: false, error: "Finding already resolved", state };
  const targetState = typeof readTarget === "function" ? await readTarget({ finding, payload }) : {};
  const remediationState = { ...state, entries: targetState.entries || state.entries || [], sources: targetState.sources || state.sources || [] };
  const result = await remediationService.remediateFindings({
    actor: payload.actor || "wiki.lint.remediation.prepare",
    findings: [{ ...finding, status: "open" }],
    state: remediationState,
    allowMediumRiskAutoApply: false,
    ignoreRetryPolicy: true,
    executionContext
  });
  const executions = Array.isArray(result.executions) ? result.executions : [];
  if (executions.length) {
    applyRemediationFindingUpdates(state, executions, now);
    state.lintExecutions = [...executions, ...(state.lintExecutions || [])].slice(0, 500);
  }
  const persisted = await write(state);
  if (result.deferred?.length) confirmRemediationDispatchPersistence(persisted);
  const scheduled = await remediationService.dispatchDeferred?.(result, executionContext) || [];
  await auditRecord("wiki.lint.remediation.prepare", {
    actor: payload.actor || "wiki.lint.remediation.prepare",
    findingId,
    executions: executions.length,
    summary: result.summary || null
  });
  return { ok: true, state, findingId, executions, scheduled, blocked: result.blocked || [], summary: result.summary || null };
}

module.exports = { prepareStoredRemediationPatch };
