"use strict";

const { Result } = require("../shared/result.js");
const { applyFinancingIngestReopenBudget } = require("./financing-ingest-attempt-budget.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  reopenRadarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");
const {
  candidateKey,
  cleanCell,
  inspectCandidateSubjectConsistency
} = require("./auto-ingest-utils.js");
const { resolveFinancingRadarSearchPort } = require("./financing-radar-search-port.js");

const DEFAULT_IDENTITY_EVIDENCE_MIN_SOURCES = 2;
const DEFAULT_IDENTITY_EVIDENCE_MAX_PAGES = 6;
const DEFAULT_IDENTITY_RESOLUTION_MAX_ATTEMPTS = 3;
const DEFAULT_IDENTITY_RETRY_DELAY_MS = 6 * 60 * 60 * 1000;

function createFinancingCandidateIdentityService(deps = {}) {
  const searchPort = resolveFinancingRadarSearchPort(deps);
  const readReconciledState = deps.readReconciledState;
  const writeRadarState = deps.writeRadarState;
  const persistCandidate = deps.persistCandidate;
  const now = deps.now || (() => new Date());
  const audit = createAuditRecorder(deps.appendAuditEvent || deps.stateStore?.appendAuditEvent);

  async function prepareCandidate(candidate = {}, config = {}) {
    const inspection = inspectCandidateSubjectConsistency(candidate);
    if (inspection.ok) return Result.ok({ candidate, changed: false });
    const verified = await verifyAliasPair(candidate, inspection.subject, config);
    if (!verified.ok) return verified;
    const saved = await persistCandidatePatch(candidate, verified.candidate);
    if (saved) verified.candidate = saved;
    await recordIdentityAudit("verified", verified.candidate, "");
    return verified;
  }

  async function repairFailedCandidates(state = {}, config = {}) {
    const candidates = Array.isArray(state.financingRadar?.candidates)
      ? state.financingRadar.candidates
      : [];
    const currentTime = now();
    const target = candidates.find((candidate) => isRepairableIdentityFailure(
      candidate,
      currentTime.getTime(),
      identityResolutionMaxAttempts(config)
    ));
    if (!target) return state;
    const inspection = inspectCandidateSubjectConsistency(target);
    if (inspection.ok) return state;
    const verified = await verifyAliasPair(target, inspection.subject, config);
    const timestamp = now().toISOString();
    const nextAttempts = Number(target.identityResolutionAttempts || 0) + 1;
    const exhausted = nextAttempts >= identityResolutionMaxAttempts(config);
    const patch = verified.ok
      ? applyFinancingIngestReopenBudget({
        ...verified.candidate,
        autoIngestStatus: "",
        autoIngestDisposition: "",
        autoIngestFailureCategory: "",
        autoIngestError: "",
        autoIngestJobId: "",
        autoIngestNextRetryAt: "",
        ...reopenRadarCandidateWorkflowPatch(target, "", { updatedAt: timestamp })
      }, config, timestamp)
      : {
        ...target,
        identityResolutionStatus: exhausted ? "exhausted" : "failed",
        identityResolutionError: exhausted
          ? `${verified.error}；主体别名自动核验已达到 ${nextAttempts}/${identityResolutionMaxAttempts(config)} 次上限，保留候选等待人工核验。`
          : verified.error,
        identityResolutionAttempts: nextAttempts,
        identityResolutionNextRetryAt: exhausted
          ? ""
          : new Date(now().getTime() + identityRetryDelay(config)).toISOString(),
        identityResolutionUpdatedAt: timestamp
      };
    const nextRadar = replaceCandidate(state.financingRadar || {}, target, patch, timestamp);
    if (persistCandidate) await persistCandidate(target, patch);
    else await writeRadarState(nextRadar);
    await recordIdentityAudit(verified.ok ? "verified" : (exhausted ? "exhausted" : "failed"), patch, verified.error || "");
    return { ...state, financingRadar: nextRadar };
  }

  async function verifyAliasPair(candidate, subject, config) {
    if (typeof searchPort?.searchCompany !== "function") {
      return Result.fail("融资主体别名核验服务未配置");
    }
    try {
      const companyName = cleanCell(candidate.companyName);
      const result = await searchPort.searchCompany(companyName, buildIdentityQueries(companyName, subject), {
        queryLimit: 2,
        maxHydratedPages: identityMaxPages(config),
        targetUsablePages: identityMinSources(config)
      });
      const evidence = collectAliasEvidence(result.pages || [], companyName, subject);
      if (evidence.length < identityMinSources(config)) {
        return Result.fail(`融资主体别名证据不足：需要 ${identityMinSources(config)} 个不同来源，当前 ${evidence.length} 个`);
      }
      const timestamp = now().toISOString();
      return Result.ok({
        changed: true,
        candidate: {
          ...candidate,
          aliases: uniqueNames([...normalizeAliases(candidate), subject], companyName),
          identityResolutionStatus: "verified",
          identityResolutionError: "",
          identityResolutionUpdatedAt: timestamp,
          identityResolutionNextRetryAt: "",
          identityResolution: {
            version: 1,
            method: "explicit-alias-pair",
            subject,
            evidence,
            verifiedAt: timestamp
          }
        }
      });
    } catch (error) {
      return Result.fail(error);
    }
  }

  async function persistCandidatePatch(candidate, patched) {
    if (persistCandidate) return persistCandidate(candidate, patched);
    if (!readReconciledState || !writeRadarState) return;
    const latest = await readReconciledState();
    const timestamp = now().toISOString();
    await writeRadarState(replaceCandidate(latest.financingRadar || {}, candidate, patched, timestamp));
  }

  async function recordIdentityAudit(status, candidate, reason) {
    await audit.record("financing.radar.candidate_identity_resolution", {
      actor: "融资雷达后台",
      status,
      companyName: candidate.companyName || "",
      aliases: candidate.aliases || [],
      sourceUrl: candidate.sourceUrl || "",
      reason,
      evidence: candidate.identityResolution?.evidence || []
    });
  }

  return { prepareCandidate, repairFailedCandidates };
}

function collectAliasEvidence(pages = [], companyName = "", subject = "") {
  const byHost = new Map();
  for (const page of pages || []) {
    const url = normalizeHttpUrl(page?.url);
    const text = cleanCell([page?.title, page?.rawText, page?.searchSummary, page?.searchSnippet].filter(Boolean).join(" "));
    if (!url || !hasExplicitAliasPair(text, companyName, subject)) continue;
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (!byHost.has(host)) byHost.set(host, { url, title: cleanCell(page.title), host });
  }
  return Array.from(byHost.values());
}

function hasExplicitAliasPair(text = "", left = "", right = "") {
  const value = cleanCell(text);
  const a = escapeRegExp(cleanCell(left));
  const b = escapeRegExp(cleanCell(right));
  if (!value || !a || !b) return false;
  const separator = String.raw`\s*(?:[（(【\[/、·|｜]\s*)`;
  const closer = String.raw`\s*[）)】\]]?`;
  return new RegExp(`(?:${a}${separator}${b}${closer}|${b}${separator}${a}${closer})`, "i").test(value);
}

function buildIdentityQueries(companyName, subject) {
  return [
    { key: "主体别名1", query: `"${companyName}" "${subject}" 公司` },
    { key: "主体别名2", query: `${companyName} ${subject} 融资` }
  ];
}

function isRepairableIdentityFailure(
  candidate = {},
  currentTimeMs = Date.now(),
  maxAttempts = DEFAULT_IDENTITY_RESOLUTION_MAX_ATTEMPTS
) {
  if (candidate.autoIngestStatus !== "failed") return false;
  if (candidate.status === "已归档" || candidate.archivedAt || candidate.archiveReason) return false;
  if (!/候选主体不一致/.test(String(candidate.autoIngestError || ""))) return false;
  if (Number(candidate.identityResolutionAttempts || 0) >= maxAttempts) return false;
  const nextRetryAt = Date.parse(candidate.identityResolutionNextRetryAt || "");
  return !Number.isFinite(nextRetryAt) || nextRetryAt <= currentTimeMs;
}

function replaceCandidate(radar, candidate, patch, updatedAt) {
  const key = candidateKey(candidate);
  return {
    ...radar,
    candidates: (radar.candidates || []).map((item) => candidateKey(item) === key ? patch : item),
    updatedAt
  };
}

function uniqueNames(values, companyName) {
  const canonical = cleanCell(companyName).toLowerCase();
  return Array.from(new Set((values || []).map(cleanCell).filter(Boolean)))
    .filter((name) => name.toLowerCase() !== canonical);
}

function normalizeAliases(candidate = {}) {
  const value = candidate.aliases || candidate.companyAliases || [];
  return Array.isArray(value) ? value : [value];
}

function normalizeHttpUrl(value) {
  try {
    const url = new URL(cleanCell(value));
    return /^https?:$/.test(url.protocol) ? url.toString() : "";
  } catch {
    return "";
  }
}

function identityMinSources(config) {
  return positiveInteger(config.identityEvidenceMinSources, DEFAULT_IDENTITY_EVIDENCE_MIN_SOURCES, 2);
}

function identityMaxPages(config) {
  return positiveInteger(config.identityEvidenceMaxPages, DEFAULT_IDENTITY_EVIDENCE_MAX_PAGES, 2);
}

function identityRetryDelay(config) {
  return positiveInteger(config.identityResolutionRetryDelayMs, DEFAULT_IDENTITY_RETRY_DELAY_MS, 60_000);
}

function identityResolutionMaxAttempts(config) {
  return positiveInteger(
    config.identityResolutionMaxAttempts,
    DEFAULT_IDENTITY_RESOLUTION_MAX_ATTEMPTS,
    1
  );
}

function positiveInteger(value, fallback, minimum) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(minimum, Math.floor(parsed)) : fallback;
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  DEFAULT_IDENTITY_RESOLUTION_MAX_ATTEMPTS,
  collectAliasEvidence,
  createFinancingCandidateIdentityService,
  hasExplicitAliasPair
};
