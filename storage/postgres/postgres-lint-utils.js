"use strict";
const { lintSourceVersion } = require("./postgres-lint-source-writer.js");

function buildLintStatusResult(value = {}, page = {}) {
  const findingsLimit = normalizePositiveInt(page.findingsLimit, 50, 500);
  const findingsOffset = Math.max(0, Number(page.findingsOffset) || 0);
  const executionsLimit = normalizePositiveInt(page.executionsLimit, 20, 200);
  const runsLimit = normalizePositiveInt(page.runsLimit, 20, 100);
  const findingsTotal = Math.max(0, Number(page.findingsTotal) || 0);
  const executionsTotal = Math.max(0, Number(page.executionsTotal) || 0);
  const runsTotal = Math.max(0, Number(page.runsTotal) || 0);
  return {
    ok: true,
    lintFindings: Array.isArray(value.lintFindings) ? value.lintFindings : [],
    lintExecutions: Array.isArray(value.lintExecutions) ? value.lintExecutions : [],
    lintRuns: Array.isArray(value.lintRuns) ? value.lintRuns : [],
    lintConfig: value.lintConfig || {},
    lintHealth: value.lintHealth || {},
    lintPage: {
      findings: {
        total: findingsTotal,
        limit: findingsLimit,
        offset: findingsOffset,
        hasMore: findingsOffset + (Array.isArray(value.lintFindings) ? value.lintFindings.length : 0) < findingsTotal
      },
      executions: {
        total: executionsTotal,
        limit: executionsLimit,
        offset: 0,
        hasMore: (Array.isArray(value.lintExecutions) ? value.lintExecutions.length : 0) < executionsTotal
      },
      runs: {
        total: runsTotal,
        limit: runsLimit,
        offset: 0,
        hasMore: (Array.isArray(value.lintRuns) ? value.lintRuns.length : 0) < runsTotal
      }
    }
  };
}

function normalizeLintState(value = {}) {
  return {
    ...(value.lintSnapshot === undefined ? {} : { lintSnapshot: value.lintSnapshot }),
    lintFindings: Array.isArray(value.lintFindings) ? value.lintFindings : [],
    lintExecutions: Array.isArray(value.lintExecutions) ? value.lintExecutions : [],
    lintRuns: Array.isArray(value.lintRuns) ? value.lintRuns : [],
    lintHealth: value.lintHealth || {}
  };
}

function compactLintScanSource(source = {}, contentHash = "") {
  if (!source?.id) return null;
  // This object is writable: only prompt builders may truncate source evidence.
  return { ...source, lintContentHash: contentHash || source.contentHash || "", lintSourceVersion: lintSourceVersion(source) };
}

function compactLintScanEntry(entry = {}, contentHash = "") {
  if (!entry?.id) return null;
  // Deterministic lint repairs persist this record, so it must remain lossless.
  // Prompt builders, rather than the writable record, own text budgets.
  return {
    ...entry,
    id: entry.id,
    title: entry.title || "",
    type: entry.type || "",
    status: entry.status || "",
    updatedAt: entry.updatedAt || "",
    lintContentHash: contentHash || entry.contentHash || "",
    sourceIds: Array.isArray(entry.sourceIds) ? entry.sourceIds : [],
    citations: entry.citations || {},
    summary: entry.summary || "",
    companyIntro: entry.companyIntro || "",
    sections: entry.sections || {},
    companyIntroData: entry.companyIntroData || null,
    companyAliases: Array.isArray(entry.companyAliases) ? entry.companyAliases : [],
    aliases: Array.isArray(entry.aliases) ? entry.aliases : []
  };
}


function normalizePositiveInt(value, fallback, max = 1000) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(1, Math.min(max, Math.floor(parsed)));
}

module.exports = {
  buildLintStatusResult,
  normalizeLintState,
  compactLintScanSource,
  compactLintScanEntry,
  normalizePositiveInt
};
