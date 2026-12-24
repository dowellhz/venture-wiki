"use strict";

const { Result, resultToError } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { isAbortError, signalWithTimeout, throwIfAborted } = require("../storage/jobs/job-abort.js");
const { RADAR_WORKFLOW_EVENTS, radarCandidateWorkflowPatch } = require("../shared/radar-candidate-workflow-state-machine.js");
const { cleanCell, normalizeCompanyName } = require("./auto-ingest-utils.js");
const { parseHttpEvidenceUrls } = require("../shared/evidence-url-list.js");
const { EXPIRED_DRAFT, expiredDraftCandidatePatch } = require("./financing-draft-expiration-service.js");
const { archiveOverseasCandidate, isGroundedDomesticCandidate, shouldArchiveAsOverseas } = require("./financing-candidate-library-routing-service.js");

const BLOCKING_CODE = "entity-routing-evidence";
const VERSION = 1;
const MAX_SEARCH_ATTEMPTS = 2;
const MAX_MODEL_ATTEMPTS = 2;
const MAX_CANDIDATES_PER_PASS = 3;
const MAX_LEGACY_DRAFT_CHECKS_PER_PASS = 12;
const TIMEOUT_MS = 90_000;
const RETRY_DELAY_MS = 15 * 60_000;
const MAX_AGE_MS = 24 * 60 * 60_000;

function createFinancingEntityEvidenceRecoveryService({
  searchPort, workCoordinator, prepareBudget, normalizeCandidate, readDraftById, readSourcesByIds,
  appendAuditEvent, now = Date.now
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function recover(state, config) {
    if (!workCoordinator?.isDurable?.() || !readDraftById) return;
    const candidates = state?.financingRadar?.candidates || [];
    const legacy = candidates.filter(needsLegacyDraftCheck).slice(0, MAX_LEGACY_DRAFT_CHECKS_PER_PASS);
    for (let offset = 0; offset < legacy.length; offset += MAX_CANDIDATES_PER_PASS) {
      await settleBatch(legacy.slice(offset, offset + MAX_CANDIDATES_PER_PASS), config, true);
    }
    if (config.aiSemanticNormalizationEnabled === false || !searchPort?.searchCompany || !prepareBudget || !normalizeCandidate) return;
    const due = candidates.filter(candidate => isDue(candidate, now()));
    // Reserve slots for scheduled retries before claiming fresh work.
    due.sort((left, right) => Number(hasScheduledRetry(right)) - Number(hasScheduledRetry(left)));
    await settleBatch(due.slice(0, MAX_CANDIDATES_PER_PASS), config, false);
  }

  async function settleBatch(candidates, config, legacyCheck) {
    const results = await Promise.allSettled(candidates.map(async candidate => {
      const owned = await workCoordinator.claimCandidate(candidate, "supplement_entity_evidence", {
        leaseDurationMs: config.autoIngestCandidateWorkLeaseMs
      });
      if (!owned.ok) throw resultToError(owned);
      if (!owned.claimed) return;
      const result = await recoverOwned(owned.claim, config, legacyCheck);
      const saved = await workCoordinator.releaseCandidate(result.claim, result.release);
      if (!saved.ok) throw resultToError(saved);
      if (saved.claim?.candidate) Object.assign(candidate, saved.claim.candidate);
      await audit.record("financing.radar.entity_evidence.recovered", {
        candidateId: candidate.id, draftId: candidate.autoIngestDraftId, outcome: result.release.outcome,
        code: result.release.checkpoint?.entityEvidenceRecovery?.code
      });
    }));
    const failed = results.find(result => result.status === "rejected");
    if (failed) throw failed.reason;
  }

  async function recoverOwned(initialClaim, config, legacyCheck) {
    let claim = initialClaim;
    const candidate = claim.candidate;
    if (!(legacyCheck ? needsLegacyDraftCheck(candidate) : isDue(candidate, now()))) {
      return { claim, release: { outcome: "no_longer_due" } };
    }
    const previous = claim.work.checkpoint?.entityEvidenceRecovery;
    const work = previous?.version === VERSION && previous.draftId === candidate.autoIngestDraftId
      ? { ...previous } : { version: VERSION, draftId: candidate.autoIngestDraftId, startedAt: now(), searches: 0, models: 0 };
    const time = signalWithTimeout(undefined, TIMEOUT_MS);
    try {
      const draft = await readDraftById(work.draftId);
      const expiredPatch = expiredDraftCandidatePatch(candidate, draft, new Date(now()).toISOString());
      if (expiredPatch) {
        work.draftArchiveReason = draft.archiveReason;
        return finish(EXPIRED_DRAFT, expiredPatch);
      }
      if (!draft || draft.type !== "公司" || draft.lifecycleStatus === "已归档") return finish("draft_not_recoverable");
      if (legacyCheck) {
        if (!work.searches && !work.models) work.startedAt = now();
        return finish("draft_available_again", null, null, true);
      }
      if (now() - work.startedAt >= MAX_AGE_MS) return finish("entity_evidence_time_exhausted");
      if (!work.sources?.length) {
        if (work.searches >= MAX_SEARCH_ATTEMPTS) return finish("entity_evidence_search_exhausted");
        work.searches++;
        await checkpoint("entity_search_reserved");
        const prepared = await openBudget();
        if (!prepared.ok) return finishBudgetFailure(prepared, work.searches < MAX_SEARCH_ATTEMPTS);
        let sources = await searchForSources(searchPort, candidate, work.searches, {
          ...prepared.context, includeStartupSites: false, signal: time.signal
        });
        if (!sources.length && readSourcesByIds && draft.sourceIds?.length) {
          const archived = await readSourcesByIds(draft.sourceIds.slice(0, 8));
          const pages = (archived || []).flatMap(source => source.publicPages || source.data?.publicPages || []);
          sources = selectSources(pages, cleanCell(candidate.companyName));
        }
        throwIfAborted(time.signal);
        work.sources = sources;
        await checkpoint("entity_sources_saved");
      }
      if (!work.sources.length) return work.searches < MAX_SEARCH_ATTEMPTS
        ? finish("entity_evidence_no_sources", null, null, true) : finish("entity_evidence_search_exhausted");
      if (work.models >= MAX_MODEL_ATTEMPTS) return finish("entity_evidence_model_exhausted");
      work.models++;
      await checkpoint("entity_model_reserved");
      const prepared = await openBudget();
      if (!prepared.ok) return finishBudgetFailure(prepared, work.models < MAX_MODEL_ATTEMPTS);
      throwIfAborted(time.signal);
      const normalized = await normalizeCandidate({
        ...candidate,
        entityRouting: null,
        entityEvidenceRecovery: true,
        sourceText: entitySourceText(candidate, work.sources)
      }, config, { ...prepared.context, signal: time.signal });
      throwIfAborted(time.signal);
      const modelFailure = normalized?.semanticNormalization?.modelFailure;
      if (modelFailure) return finish(modelFailure.code || "entity_evidence_model_blocked");
      if (normalized?.semanticNormalization?.reason === "ai-call-failed") {
        return finish("entity_evidence_model_failed", null, null, work.models < MAX_MODEL_ATTEMPTS);
      }
      const quote = cleanCell(normalized?.entityRouting?.evidenceQuote);
      const subject = normalizeCompanyName(candidate.companyName);
      const source = work.sources.find(page => quote && page.text.includes(quote) && subject
        && normalizeCompanyName(normalized?.companyName) === subject
        && page.text.toLowerCase().includes(cleanCell(normalized.companyName).toLowerCase()));
      if (!source) return finish("entity_evidence_unconfirmed");
      const evidence = { ...normalized.entityRouting, evidenceSourceUrl: source.url };
      const routed = { ...candidate, entityRouting: evidence, semanticNormalization: normalized.semanticNormalization };
      if (shouldArchiveAsOverseas(routed, config)) {
        const archived = archiveOverseasCandidate(routed, new Date(now()).toISOString());
        return finish("overseas", { ...archived, autoIngestDraftId: work.draftId }, evidence);
      }
      if (isGroundedDomesticCandidate(routed, config)) return finish("domestic", {
        entityRouting: evidence, semanticNormalization: normalized.semanticNormalization,
        autoIngestDisposition: "recoverable-draft",
        autoIngestFailureCategory: "",
        autoIngestError: "",
        ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.DRAFT_RETAINED, {
          updatedAt: new Date(now()).toISOString()
        })
      }, evidence);
      return finish("entity_evidence_unconfirmed");
    } catch (error) {
      if (legacyCheck) return { claim, release: { outcome: "legacy_draft_check_failed" } };
      const retry = now() - work.startedAt < MAX_AGE_MS
        && (work.sources?.length ? work.models < MAX_MODEL_ATTEMPTS : work.searches < MAX_SEARCH_ATTEMPTS);
      const code = time.timedOut() ? "entity_evidence_timeout" : isAbortError(error) ? "entity_evidence_aborted" : "entity_evidence_failed";
      return finish(code, null, null, retry, error.message);
    } finally { time.clear(); }

    async function checkpoint(step) {
      const saved = await workCoordinator.checkpointCandidate(claim, { step, entityEvidenceRecovery: work }, {
        leaseDurationMs: config.autoIngestCandidateWorkLeaseMs
      });
      if (!saved.ok) throw resultToError(saved);
      claim = saved.claim;
    }

    async function openBudget() {
      const prepared = await prepareBudget(claim);
      claim = prepared.claim || claim;
      if (prepared.ok && !prepared.context?.modelCallBudget) {
        return Result.fail("自动补证缺少原任务的模型预算", { code: "RADAR_MODEL_BUDGET_UNAVAILABLE" });
      }
      return prepared;
    }

    function finishBudgetFailure(failure, canRetry) {
      return finish(failure.code || "RADAR_MODEL_BUDGET_UNAVAILABLE", null, null,
        canRetry && failure.retryable === true, failure.error);
    }

    function finish(code, patch, evidence, retry = false, error = "") {
      const at = new Date(now()).toISOString();
      const details = { ...work, code, evidence, error: String(error).slice(0, 500), updatedAt: at };
      const reason = retry ? "自动补证暂未完成，已保留草稿并安排重试。"
        : blockedEvidenceMessage(code);
      return { claim, release: {
        outcome: code,
        checkpoint: { step: "entity_evidence_settled", entityEvidenceRecovery: details },
        candidatePatch: { ...(patch || {
          autoIngestDisposition: retry ? "entity-evidence-pending" : "entity-evidence-blocked",
          autoIngestError: reason,
          ...radarCandidateWorkflowPatch(candidate, retry
            ? RADAR_WORKFLOW_EVENTS.ENTITY_EVIDENCE_REQUIRED : RADAR_WORKFLOW_EVENTS.EVIDENCE_EXHAUSTED, {
            updatedAt: at, nextActionAt: retry ? new Date(now() + RETRY_DELAY_MS).toISOString() : ""
          })
        }), entityEvidenceRecovery: { version: VERSION, code, evidence, updatedAt: at } }
      } };
    }
  }

  return { recover };
}

function blockedEvidenceMessage(code) {
  if (code === "draft_not_recoverable") return "关联草稿当前不可用，已保留候选、草稿引用和现有来源。";
  if (code.includes("BUDGET")) return "原任务模型预算不可用，已保留草稿和来源并停止自动补证。";
  return "自动补证尚无法确认主体归属，已保留草稿和来源等待新证据。";
}

function isDue(candidate, at) {
  const workflow = candidate.workflow || {};
  const oldEmptySearch = workflow.nextAction === "await_new_evidence"
    && candidate.entityEvidenceRecovery?.code === "entity_evidence_no_sources";
  return Boolean(hasRetainedDraftCandidate(candidate)
    && (oldEmptySearch || (workflow.blockingCode === BLOCKING_CODE
      && (workflow.stage === "manual_review" || workflow.nextAction === "supplement_entity_evidence")))
    && !(Date.parse(workflow.nextActionAt) > at));
}

function hasRetainedDraftCandidate(candidate) {
  return Boolean(candidate.companyName && candidate.autoIngestDraftId && !candidate.entryId && !candidate.autoIngestEntryId
    && !candidate.autoIngestJobId && !candidate.archivedAt && candidate.workflow?.outcome === "blocked");
}

function needsLegacyDraftCheck(candidate) {
  return hasRetainedDraftCandidate(candidate) && candidate.workflow.nextAction === "await_new_evidence"
    && candidate.entityEvidenceRecovery?.code === "draft_unavailable";
}

function hasScheduledRetry(candidate) {
  return Boolean(candidate.workflow?.nextActionAt);
}

async function searchForSources(searchPort, candidate, attempt, context) {
  const name = cleanCell(candidate.companyName);
  const queries = attempt === 1 ? [
    { key: "公司主体归属", query: `"${name}" 公司 总部` },
    { key: "融资主体归属", query: `"${name}" 融资 公司` }
  ] : [
    { key: "企业注册主体", query: `"${name}" 注册地 官网` },
    { key: "英文主体归属", query: `"${name}" funding headquarters` }
  ];
  const result = await searchPort.searchCompany(name, queries, {
    ...context, queryLimit: 2, maxHydratedPages: 3, targetUsablePages: 3
  });
  const sources = selectSources(result?.pages || [], name);
  if (!sources.length && result?.providerFailures?.length) throw resultToError(Result.fail("主体补证搜索服务暂不可用"));
  return sources;
}

function selectSources(pages, name) {
  const sources = [];
  const seen = new Set();
  for (const page of pages) {
    if (!page || page.fullText !== true || page.entityRelevant === false) continue;
    const [url] = parseHttpEvidenceUrls(page.url || page.canonicalUrl, { maxUrls: 1 });
    const rawText = cleanCell(page.rawText);
    const subjectAt = rawText.toLowerCase().indexOf(name.toLowerCase());
    const start = Math.max(0, subjectAt - 600);
    const text = rawText.slice(start, start + 2600);
    if (!url || subjectAt < 0 || text.length < 40 || seen.has(url)) continue;
    seen.add(url);
    sources.push({ url, text, title: cleanCell(page.title).slice(0, 160) });
    if (sources.length === 3) break;
  }
  return sources;
}

function entitySourceText(candidate, sources) {
  return [...sources.map(page => `[来源：${page.url}] ${page.text}`), cleanCell(candidate.sourceText).slice(0, 2400)].join("\n\n");
}

module.exports = { createFinancingEntityEvidenceRecoveryService };
