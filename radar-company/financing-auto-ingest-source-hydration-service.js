"use strict";

const { createAuditRecorder } = require("../shared/service-decorators.js");
const { Result } = require("../shared/result.js");
const {
  cleanCell,
  describeError,
  hasAutoIngestReadySourceEvidence,
  inspectAutoIngestAdmission
} = require("./auto-ingest-utils.js");
const { applyFinancingCandidateContract } = require("./financing-candidate-contract.js");
const { createFinancingCandidateSourceStore } = require("./financing-candidate-source-store.js");
const { applyRadarCompanyNameNormalization } = require("./radar-company-name-normalizer.js");
const { readPositiveInt } = require("./worker-runtime.js");
const { resolveFinancingRadarSearchPort } = require("./financing-radar-search-port.js");
const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");

const DEFAULT_SOURCE_HYDRATION_MAX_PER_RUN = 3;
const DEFAULT_SOURCE_HYDRATION_MAX_PAGES = 3;
const DEFAULT_SOURCE_HYDRATION_RETRY_DELAY_MS = 6 * 60 * 60 * 1000;

function createFinancingAutoIngestSourceHydrationService(deps = {}) {
  const searchPort = resolveFinancingRadarSearchPort(deps);
  const writeRadarState = deps.writeRadarState;
  const log = deps.log || (() => {});
  const now = deps.now || (() => new Date());
  const audit = createAuditRecorder(deps.stateStore?.appendAuditEvent || deps.appendAuditEvent);
  const workCoordinator = deps.workCoordinator || createLocalCandidateWorkCoordinator();
  const { storeRadarCandidateSourceText } = createFinancingCandidateSourceStore({
    sourceDir: deps.sourceDir,
    maxSnapshotBytes: deps.sourceSnapshotMaxBytes
  });

  async function hydrateSourceEvidenceForAutoIngest(state = {}, config = {}, findExistingCompany) {
    if (!isHydrationEnabled(config) || typeof searchPort?.searchCompany !== "function") return state;
    const candidates = Array.isArray(state.financingRadar?.candidates) ? state.financingRadar.candidates : [];
    if (!candidates.length) return state;
    const entries = Array.isArray(state.entries) ? state.entries : [];
    const limit = readPositiveInt(config.autoIngestSourceHydrationMaxPerRun, DEFAULT_SOURCE_HYDRATION_MAX_PER_RUN);
    const nextCandidates = [...candidates];
    let changed = false;
    let aggregateWriteRequired = false;
    let hydrated = 0;

    for (let index = 0; index < nextCandidates.length && hydrated < limit; index += 1) {
      const candidate = nextCandidates[index];
      const inspection = inspectAutoIngestAdmission(candidate, entries, config, findExistingCompany);
      if (inspection.reason !== "source-evidence-not-ready") continue;
      const exhausted = isHydrationExhausted(candidate, config);
      if (!exhausted && !isHydrationRetryDue(candidate, config)) continue;
      const claimed = await workCoordinator.claimCandidate(inspection.candidate, "hydrate_evidence", {
        leaseDurationMs: config.autoIngestCandidateWorkLeaseMs
      });
      if (!claimed.ok) {
        await recordCandidateWorkFailure("claim", candidate, claimed.error);
        continue;
      }
      if (!claimed.claimed) continue;
      const checkpointed = await workCoordinator.checkpointCandidate(claimed.claim, {
        step: exhausted ? "reconciling_evidence_exhaustion" : "fetching_evidence",
        updatedAt: now().toISOString()
      }, {
        leaseDurationMs: config.autoIngestCandidateWorkLeaseMs
      });
      if (!checkpointed.ok) {
        await recordCandidateWorkFailure("checkpoint", candidate, checkpointed.error);
        continue;
      }
      const activeClaim = checkpointed.claim;
      const claimedCandidate = activeClaim?.candidate || inspection.candidate;
      hydrated += 1;
      const result = exhausted
        ? { ok: false, error: candidate.sourceEvidenceHydrationError || "补充检索未返回满足自动入库门禁的来源正文" }
        : await hydrateOneCandidate(claimedCandidate, config);
      const nextCandidate = result.ok
        ? result.candidate
        : (exhausted
          ? markHydrationExhausted(claimedCandidate, result.error, config)
          : markHydrationFailure(claimedCandidate, result.error, config));
      const released = await workCoordinator.releaseCandidate(activeClaim, {
        status: "completed",
        outcome: result.ok ? "evidence_ready" : (exhausted ? "evidence_exhausted" : "evidence_retry_scheduled"),
        candidatePatch: nextCandidate,
        checkpoint: {
          step: "evidence_hydration_completed",
          outcome: result.ok ? "evidence_ready" : (exhausted ? "evidence_exhausted" : "evidence_retry_scheduled"),
          sourceUrl: result.ok ? result.candidate.sourceUrl || "" : "",
          error: result.ok ? "" : result.error || "",
          completedAt: now().toISOString()
        }
      });
      if (!released.ok) {
        await recordCandidateWorkFailure("release", candidate, released.error);
        continue;
      }
      changed = true;
      aggregateWriteRequired ||= !claimed.durable;
      nextCandidates[index] = released.claim?.candidate || nextCandidate;
      await recordHydrationAudit(result, claimedCandidate, nextCandidates[index]);
    }

    if (!changed) return state;
    const nextRadar = {
      ...(state.financingRadar || {}),
      candidates: nextCandidates,
      updatedAt: now().toISOString()
    };
    if (aggregateWriteRequired) await writeRadarState(nextRadar);
    return {
      ...state,
      financingRadar: nextRadar
    };
  }

  async function hydrateOneCandidate(candidate = {}, config = {}) {
    try {
      const queries = buildSourceHydrationQueries(candidate);
      const result = await searchPort.searchCompany(candidate.companyName, queries, {
        queryLimit: queries.length,
        maxHydratedPages: readPositiveInt(config.autoIngestSourceHydrationMaxPages, DEFAULT_SOURCE_HYDRATION_MAX_PAGES),
        targetUsablePages: 1
      });
      const page = selectReadySourcePage(candidate, result.pages || [], config);
      if (!page) return { ok: false, error: "补充检索未返回满足自动入库门禁的来源正文" };
      return { ok: true, candidate: await buildHydratedCandidate(candidate, page, config) };
    } catch (error) {
      const message = describeError(error);
      log(`source-hydration-failed company=${candidate.companyName || ""} reason=${message}`);
      return { ok: false, error: message };
    }
  }

  async function buildHydratedCandidate(candidate, page, config) {
    const fullSourceText = cleanCell(page.rawText || page.searchSummary || page.searchSnippet || "");
    const sourceText = buildReadySourceEvidencePreview(candidate, fullSourceText, config);
    const sourceUrl = cleanCell(page.url) || candidate.sourceUrl;
    const stored = await storeRadarCandidateSourceText({ ...candidate, sourceUrl }, fullSourceText, config);
    const hydrated = {
      ...candidate,
      originalSourceUrl: candidate.originalSourceUrl || (sourceUrl !== candidate.sourceUrl ? candidate.sourceUrl : ""),
      sourceUrl,
      sourceTitle: cleanCell(page.title) || candidate.sourceTitle || "",
      sourceText,
      sourceTextRef: stored.ref,
      sourceTextTruncated: stored.truncated,
      sourceEvidenceHydrationStatus: "succeeded",
      sourceEvidenceHydratedAt: now().toISOString(),
      sourceEvidenceHydrationError: "",
      sourceEvidenceHydrationNextRetryAt: "",
      sourceEvidenceHydrationQuery: cleanCell(page.query)
    };
    const contracted = applyFinancingCandidateContract(applyRadarCompanyNameNormalization(hydrated).candidate);
    return {
      ...contracted,
      ...radarCandidateWorkflowPatch(contracted, RADAR_WORKFLOW_EVENTS.EVIDENCE_READY, {
        updatedAt: hydrated.sourceEvidenceHydratedAt
      })
    };
  }

  function markHydrationFailure(candidate = {}, error, config = {}) {
    const retryDelayMs = readPositiveInt(config.autoIngestSourceHydrationRetryDelayMs, DEFAULT_SOURCE_HYDRATION_RETRY_DELAY_MS);
    const attempts = Number(candidate.sourceEvidenceHydrationAttempts || 0) + 1;
    const maxAttempts = readPositiveInt(config.autoIngestSourceHydrationMaxAttempts, 3);
    const exhausted = attempts >= maxAttempts;
    if (exhausted) return markHydrationExhausted(candidate, error, config, attempts);
    const updatedAt = now().toISOString();
    const nextRetryAt = new Date(now().getTime() + retryDelayMs).toISOString();
    const next = {
      ...candidate,
      sourceEvidenceHydrationStatus: "failed",
      sourceEvidenceHydrationAttempts: attempts,
      sourceEvidenceHydrationError: cleanCell(error),
      sourceEvidenceHydrationNextRetryAt: nextRetryAt
    };
    return {
      ...next,
      ...radarCandidateWorkflowPatch(next, RADAR_WORKFLOW_EVENTS.EVIDENCE_RETRY_SCHEDULED, {
        updatedAt,
        nextActionAt: nextRetryAt
      })
    };
  }

  function markHydrationExhausted(candidate = {}, error, config = {}, attemptOverride = null) {
    const maxAttempts = readPositiveInt(config.autoIngestSourceHydrationMaxAttempts, 3);
    const attempts = Math.max(maxAttempts, Number((attemptOverride ?? candidate.sourceEvidenceHydrationAttempts) || 0));
    const updatedAt = now().toISOString();
    const next = {
      ...candidate,
      sourceEvidenceHydrationStatus: "failed",
      sourceEvidenceHydrationAttempts: attempts,
      sourceEvidenceHydrationError: cleanCell(error),
      sourceEvidenceHydrationNextRetryAt: "",
      autoIngestStatus: "failed",
      autoIngestDisposition: "evidence-exhausted",
      autoIngestFailureCategory: "source-evidence",
      autoIngestError: `${cleanCell(error)}；补证已尝试 ${attempts}/${maxAttempts} 次，等待新证据或人工补充来源。`,
      autoIngestNextRetryAt: ""
    };
    return {
      ...next,
      ...radarCandidateWorkflowPatch(next, RADAR_WORKFLOW_EVENTS.EVIDENCE_EXHAUSTED, { updatedAt })
    };
  }

  async function recordHydrationAudit(result, candidate, nextCandidate) {
    await audit.record("financing.radar.auto_ingest.source_evidence_hydration", {
      actor: "融资雷达后台",
      status: result.ok ? "success" : "failed",
      companyName: candidate.companyName || "",
      sourceUrl: result.ok ? result.candidate.sourceUrl || "" : candidate.sourceUrl || "",
      originalSourceUrl: result.ok ? result.candidate.originalSourceUrl || "" : candidate.originalSourceUrl || "",
      reason: result.ok ? "" : result.error || "",
      retryAfter: result.ok ? "" : nextCandidate.sourceEvidenceHydrationNextRetryAt || ""
    });
  }

  async function recordCandidateWorkFailure(step, candidate, error) {
    await audit.record("financing.radar.candidate_work.failure", {
      actor: "融资雷达后台",
      step: `source_hydration_${step}`,
      candidateId: candidate.id || "",
      companyName: candidate.companyName || "",
      reason: error || ""
    });
  }

  return {
    hydrateSourceEvidenceForAutoIngest
  };
}

function createLocalCandidateWorkCoordinator() {
  return {
    claimCandidate: async (candidate) => Result.ok({
      claimed: true,
      durable: false,
      claim: { candidate, work: null }
    }),
    checkpointCandidate: async (claim) => Result.ok({ claim, durable: false }),
    releaseCandidate: async (claim, input = {}) => Result.ok({
      durable: false,
      claim: { ...claim, candidate: { ...(claim?.candidate || {}), ...(input.candidatePatch || {}) } }
    })
  };
}

function buildSourceHydrationQueries(candidate = {}) {
  const companyName = cleanCell(candidate.companyName);
  const round = cleanCell(candidate.round);
  const amount = cleanCell(candidate.amount);
  const investors = cleanCell(candidate.investors).split(/[、,，;；]/).map(cleanCell).filter(Boolean).slice(0, 2).join(" ");
  return [
    { key: "融资补证1", query: cleanCell(`${companyName} ${round} ${amount} 融资 投资方 金额`) },
    { key: "融资补证2", query: cleanCell(`${companyName} ${investors} ${round} 融资`) },
    { key: "融资补证3", query: cleanCell(`${companyName} 是一家 融资`) }
  ].filter((item) => item.query);
}

function selectReadySourcePage(candidate = {}, pages = [], config = {}) {
  for (const page of pages || []) {
    const sourceText = cleanCell(page.rawText || page.searchSummary || page.searchSnippet || "");
    const preview = buildReadySourceEvidencePreview(candidate, sourceText, config);
    const patched = {
      ...candidate,
      sourceUrl: cleanCell(page.url) || candidate.sourceUrl,
      sourceTitle: cleanCell(page.title),
      sourceText: preview
    };
    if (/^https?:\/\//i.test(patched.sourceUrl) && hasAutoIngestReadySourceEvidence(patched, config)) return page;
  }
  return null;
}

function buildReadySourceEvidencePreview(candidate = {}, sourceText = "", config = {}) {
  const text = cleanCell(sourceText);
  const maxChars = Math.max(100, Number(config.candidateSourcePreviewChars || 800));
  if (text.length <= maxChars) return text;
  const sentences = text.split(/(?<=[。！？；;.!?])\s*/u).map(cleanCell).filter(Boolean);
  const companyName = cleanCell(candidate.companyName);
  const selected = [];
  for (const sentence of sentences) {
    if (!isSourceEvidenceSentence(sentence, companyName)) continue;
    selected.push(sentence);
    const preview = selected.join(" ").slice(0, maxChars);
    if (hasAutoIngestReadySourceEvidence({ ...candidate, sourceText: preview }, config)) return preview;
    if (preview.length >= maxChars) break;
  }
  return text.slice(0, maxChars);
}

function isSourceEvidenceSentence(sentence = "", companyName = "") {
  if (companyName && sentence.includes(companyName)) return true;
  return /(?:是|为)一家|专注|聚焦|面向|提供|从事|研发|生产|销售|推出|开发|运营|融资|领投|跟投|参投|投资方|资本|基金|创投|[A-F]\+?轮|天使|种子|战略融资|数千万元|数亿元|\d+(?:\.\d+)?\s*(?:亿|万)/i.test(sentence);
}

function isHydrationEnabled(config = {}) {
  return config.autoIngestSourceHydrationEnabled !== false
    && String(config.autoIngestSourceHydrationEnabled || "1") !== "0";
}

function isHydrationRetryDue(candidate = {}, config = {}) {
  if (candidate.sourceEvidenceHydrationStatus === "succeeded") return false;
  const maxAttempts = readPositiveInt(config.autoIngestSourceHydrationMaxAttempts, 3);
  if (Number(candidate.sourceEvidenceHydrationAttempts || 0) >= maxAttempts) return false;
  const nextRetryAt = Date.parse(candidate.sourceEvidenceHydrationNextRetryAt || "");
  return !Number.isFinite(nextRetryAt) || nextRetryAt <= Date.now();
}

function isHydrationExhausted(candidate = {}, config = {}) {
  if (candidate.autoIngestDisposition === "evidence-exhausted") return false;
  const maxAttempts = readPositiveInt(config.autoIngestSourceHydrationMaxAttempts, 3);
  return Number(candidate.sourceEvidenceHydrationAttempts || 0) >= maxAttempts;
}

module.exports = {
  DEFAULT_SOURCE_HYDRATION_MAX_PAGES,
  DEFAULT_SOURCE_HYDRATION_MAX_PER_RUN,
  DEFAULT_SOURCE_HYDRATION_RETRY_DELAY_MS,
  buildSourceHydrationQueries,
  buildReadySourceEvidencePreview,
  createFinancingAutoIngestSourceHydrationService,
  selectReadySourcePage
};
