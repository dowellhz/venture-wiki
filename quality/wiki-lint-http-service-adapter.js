"use strict";

const { Result } = require("../shared/result.js");
const { presentFactAuditStatus } = require("./wiki-lint-fact-audit-status.js");
const { presentRemediationStatus } = require("./wiki-lint-remediation-status.js");

function createWikiLintHttpServiceAdapter({ service = null, store = null, readLocalState = null } = {}) {
  return Object.freeze({
    ...service,
    readStatus
  });

  async function readStatus(options = {}) {
    if (typeof service?.readStatus === "function") return service.readStatus(options);
    if (typeof store?.readLintStatus === "function") {
      const status = await store.readLintStatus(options);
      if (status) {
        const [factAudit, remediation] = await Promise.all([
          store.readFactAuditStatusSnapshot
            ? store.readFactAuditStatusSnapshot({
              afterEntryId: options.auditAfterEntryId || "",
              limit: bounded(options.auditLimit, 50, 100)
            }).then(presentFactAuditStatus)
            : null,
          store.readRemediationStatusSnapshot
            ? store.readRemediationStatusSnapshot({
              afterFindingId: options.repairAfterFindingId || "",
              limit: bounded(options.repairLimit, 10, 20)
            }).then(presentRemediationStatus)
            : null
        ]);
        return { ...status, factAudit, remediation };
      }
    }
    if (typeof readLocalState === "function") {
      return normalizeWikiLintStatus(await readLocalState(
        "api.wiki_lint.status", { reason: "local lint status" }
      ) || {}, options);
    }
    return Result.fail("Wiki Lint status capability unavailable", {
      unavailable: true,
      retryable: true
    });
  }
}

function normalizeWikiLintStatus(value = {}, options = {}) {
  const findings = Array.isArray(value.lintFindings) ? value.lintFindings : [];
  const executions = Array.isArray(value.lintExecutions) ? value.lintExecutions : [];
  const runs = Array.isArray(value.lintRuns) ? value.lintRuns : [];
  const findingsLimit = bounded(options.findingsLimit, 50, 500);
  const findingsOffset = Math.max(0, Number(options.findingsOffset) || 0);
  const executionsLimit = bounded(options.executionsLimit, 20, 200);
  const runsLimit = bounded(options.runsLimit, 20, 100);
  return {
    ok: true,
    lintFindings: findings.slice(findingsOffset, findingsOffset + findingsLimit),
    lintExecutions: executions.slice(0, executionsLimit),
    lintRuns: runs.slice(0, runsLimit),
    lintConfig: value.lintConfig || {},
    lintHealth: value.lintHealth || {},
    lintPage: {
      findings: page(findings.length, findingsLimit, findingsOffset),
      executions: page(executions.length, executionsLimit, 0),
      runs: page(runs.length, runsLimit, 0)
    }
  };
}

function page(total, limit, offset) {
  return { total, limit, offset, hasMore: offset + limit < total };
}

function bounded(value, fallback, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(1, Math.min(max, Math.floor(parsed)));
}

module.exports = { createWikiLintHttpServiceAdapter, normalizeWikiLintStatus };
