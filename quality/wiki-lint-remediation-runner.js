"use strict";

const { createEmptyRemediationSummary } = require("./wiki-lint-remediation-result.js");
const { DEFAULT_REMEDIATION_MAX_FAILURES } = require("./wiki-lint-remediation-planner.js");
const { buildRemediationQualityReport } = require("./wiki-lint-remediation-quality-report.js");

async function maybeRunRemediation(state, payload = {}, options = {}) {
  if (!shouldRunRemediation(state, payload) || !options.remediationService?.remediateFindings) {
    return { plans: [], executions: [], summary: createEmptyRemediationSummary() };
  }
  const result = await options.remediationService.remediateFindings({
    findings: state.lintFindings || [],
    state,
    actor: options.actor || "wiki.lint",
    executionContext: options.executionContext || {},
    allowMediumRiskAutoApply: shouldAllowAiRemediationAutoApply(state, payload)
  });
  const executions = Array.isArray(result.executions) ? result.executions : [];
  if (executions.length) {
    applyRemediationFindingUpdates(state, executions, options.now || (() => new Date().toISOString()), {
      maxFailureCount: options.maxFailureCount
    });
    state.lintExecutions = [...executions, ...(state.lintExecutions || [])].slice(0, 500);
  }
  return {
    deferred: result.deferred || [], blocked: result.blocked || [],
    plans: Array.isArray(result.plans) ? result.plans : [],
    executions,
    summary: result.summary || createEmptyRemediationSummary()
  };
}

function applyRemediationFindingUpdates(state = {}, executions = [], now = () => new Date().toISOString(), options = {}) {
  const findings = new Map((state.lintFindings || []).map((finding) => [finding.id, finding]));
  for (const execution of executions || []) {
    const finding = findings.get(execution?.findingId);
    if (!finding) continue;
    const timestamp = execution.finishedAt || now();
    finding.detail = {
      ...(finding.detail || {}),
      remediation: buildFindingRemediationDetail(execution)
    };
    finding.updatedAt = timestamp;
    if (execution.stage === "queued" && execution.status !== "failed") {
      finding.status = "awaiting_review";
    } else if (execution.stage === "applied" && execution.status === "succeeded") {
      finding.status = options.requireReaudit ? "open" : "resolved";
      finding.resolvedAt = options.requireReaudit ? "" : timestamp;
      if (options.requireReaudit) finding.detail.remediationApplied = { executionId: execution.id, requiresReaudit: true, at: timestamp };
      if (options.requireReaudit && finding.detail.auditProjection) finding.detail.auditProjection = {
        ...finding.detail.auditProjection, reviewVersion: (finding.detail.auditProjection.reviewVersion || 0) + 1
      };
    } else if (execution.status === "failed") {
      recordRemediationFailure(finding, execution, timestamp, options.maxFailureCount, options.persistentRetryBudget === true);
    }
  }
}

function recordRemediationFailure(finding = {}, execution = {}, timestamp = "", maxFailureCount = DEFAULT_REMEDIATION_MAX_FAILURES, persistentRetryBudget = false) {
  finding.detail = finding.detail || {};
  const failures = Number(finding.detail.remediationFailureCount || 0);
  const nextFailures = Number.isFinite(failures) && failures > 0 ? Math.floor(failures) + 1 : 1;
  finding.detail.lastError = execution.error || execution.quality?.failures?.join("；") || "remediation failed";
  finding.detail.lastErrorType = "remediation";
  finding.detail.lastFailedAt = timestamp;
  finding.detail.remediationFailureCount = nextFailures;
  if (!persistentRetryBudget && nextFailures >= normalizeMaxFailureCount(maxFailureCount)) {
    finding.status = "awaiting_review";
    finding.detail.remediationBlocked = {
      reason: "max-failures",
      failureCount: nextFailures,
      updatedAt: timestamp
    };
  }
}

function buildFindingRemediationDetail(execution = {}) {
  return {
    executionId: execution.id || "",
    stage: execution.stage || "",
    status: execution.status || "",
    strategy: execution.strategy || "",
    patch: execution.patch || null,
    applyResult: execution.applyResult || null,
    effects: Array.isArray(execution.effects) ? execution.effects.slice(0, 20) : [],
    quality: execution.quality || null,
    qualityReport: execution.quality ? buildRemediationQualityReport(execution) : null,
    research: summarizeResearchBundle(execution.researchBundle),
    error: execution.error || "",
    updatedAt: execution.finishedAt || ""
  };
}

function summarizeResearchBundle(bundle = null) {
  if (!bundle) return null;
  return {
    status: bundle.status || "",
    strategy: bundle.strategy || "",
    urls: Array.isArray(bundle.urls) ? bundle.urls.slice(0, 10) : [],
    sourceCount: Array.isArray(bundle.sources) ? bundle.sources.length : 0,
    researchedAt: bundle.researchedAt || ""
  };
}

function shouldRunRemediation(state, payload = {}) {
  if (payload.skipRemediation === true) return false;
  if (payload.remediate === false) return false;
  if (payload.remediate === true) return true;
  return Boolean(state.lintConfig?.remediationEnabled);
}

function shouldAllowAiRemediationAutoApply(state, payload = {}) {
  if (payload.remediationAutoApply === false) return false;
  if (payload.remediationAutoApply === true) return true;
  return Boolean(state.lintConfig?.remediationAutoApply);
}

function normalizeMaxFailureCount(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_REMEDIATION_MAX_FAILURES;
}

module.exports = {
  maybeRunRemediation,
  applyRemediationFindingUpdates,
  recordRemediationFailure,
  shouldRunRemediation,
  shouldAllowAiRemediationAutoApply
};
