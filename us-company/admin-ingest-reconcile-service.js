const { buildPublishedCandidatePatch } = require("./candidate-workflow-service.js");
const {
  collectCandidateLookupNames,
  entryMatchesLookupNames
} = require("./admin-lookup-service.js");
const {
  completeCandidateEnrichment,
  recoverInterruptedCandidateEnrichment
} = require("./candidate-enrichment-lifecycle.js");
const { resolveEnrichmentTimeBudget } = require("./enrichment-time-budget.js");
const { reconcileCandidateWorkflowState } = require("./candidate-workflow-state-service.js");
const { failCandidatePublishAttempt } = require("./candidate-publish-lifecycle.js");

const STALE_RUNNING_CANDIDATE_MS = 30 * 60 * 1000;
const ENRICHMENT_RECOVERY_GRACE_MS = 60 * 1000;

function createUsCompanyAdminIngestReconcileService({
  readIngestJob,
  writeRadarState,
  audit,
  readGeneratedUsCompanyEntries
}) {
  async function reconcileIngestJobsAction(_payload = {}, getStatus, readRadarState) {
    const before = await readRadarState({ candidatesOnly: true });
    const after = await reconcileIngestJobs(before);
    const changed = countChangedIngestCandidates(before.candidates, after.candidates);
    return { ...(await getStatus()), action: "reconcile-ingest-jobs", message: changed ? `已同步 ${changed} 个 US 入库任务。` : "没有需要同步的 US 入库任务。" };
  }

  async function reconcileIngestJobs(radar) {
    radar = await reconcilePublishedNativeCompanies(radar);
    if (typeof readIngestJob !== "function") return radar;
    const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
    const targets = candidates.filter((candidate) => candidate.ingestJobId && String(candidate.ingestStatus || "") !== "completed");
    if (!targets.length) return radar;
    const now = new Date().toISOString();
    let changed = false;
    const updates = new Map();
    for (const candidate of targets) {
      const jobId = String(candidate.ingestJobId || "").trim();
      if (!jobId) continue;
      const job = await readIngestJob(jobId, { hydrateResult: true }).catch(() => null);
      if (!job?.status) {
        if (isStaleRunningCandidate(candidate, Date.now(), STALE_RUNNING_CANDIDATE_MS)) {
          updates.set(candidate.id, {
            ingestStatus: "failed",
            ingestError: "US radar 入库任务超过 30 分钟未完成或任务丢失，已自动清理卡住状态。",
            updatedAt: now
          });
          changed = true;
        }
        continue;
      }
      if (["queued", "running"].includes(String(job.status || ""))) {
        if (job.status !== candidate.ingestStatus || candidate.ingestError) {
          updates.set(candidate.id, { ingestStatus: job.status, ingestError: "", updatedAt: now });
          changed = true;
        }
        continue;
      }
      if (job.status === "completed") {
        const result = await resolveCompletedIngestResultForCandidate(candidate, job.result, jobId);
        updates.set(candidate.id, result.ok && result.companyId
          ? {
              status: "published_new",
              ingestStatus: "completed",
              ingestCompletedAt: job.completedAt || now,
              ingestError: "",
              publishedEntryId: "",
              publishedUsCompanyId: result.companyId,
              publishedEntryTitle: result.entryTitle || result.companyName || candidate.nameEn || candidate.companyName || "",
              updatedAt: now
            }
          : { ingestStatus: "failed", ingestError: result.error || "入库任务完成但未返回公司条目", updatedAt: now });
        changed = true;
        continue;
      }
      const existingEntry = await findGeneratedEntryForCandidate(candidate);
      if (existingEntry?.id) {
        updates.set(candidate.id, buildPublishedCandidatePatch(existingEntry, candidate, {
          ingestCompletedAt: existingEntry.updatedAt || now,
          updatedAt: now
        }));
      } else {
        updates.set(candidate.id, {
          ingestStatus: job.status,
          ingestError: job.error || `入库任务 ${job.status}`,
          ingestCompletedAt: job.completedAt || now,
          updatedAt: now
        });
      }
      changed = true;
    }
    if (!changed) return radar;
    const nextCandidates = candidates.map((candidate) => updates.has(candidate.id) ? { ...candidate, ...updates.get(candidate.id) } : candidate);
    const next = { ...radar, candidates: nextCandidates, updatedAt: now };
    await writeRadarState(next);
    await audit.record("us_company.radar.ingest_reconcile", { actor: "US radar", changed: updates.size });
    return next;
  }

  async function reconcilePublishedNativeCompanies(radar) {
    const candidates = Array.isArray(radar?.candidates) ? radar.candidates : [];
    const targets = candidates.filter((candidate) => candidate?.id
      && !candidate.publishedEntryId
      && !candidate.publishedUsCompanyId
      && !/^archived/.test(String(candidate.status || ""))
      && candidate.status === "auto_publish_ready");
    if (!targets.length) return radar;
    const entries = await readGeneratedUsCompanyEntries().catch(() => []);
    if (!entries.length) return radar;
    const now = new Date().toISOString();
    const updates = new Map();
    for (const candidate of targets) {
      const entry = findGeneratedEntryForCandidateFromEntries(candidate, {}, entries);
      if (!entry?.id) continue;
      updates.set(candidate.id, {
        ...buildPublishedCandidatePatch(entry, candidate, {
          ingestCompletedAt: entry.updatedAt || now,
          updatedAt: now
        }),
        automationAppliedAt: candidate.automationAppliedAt || now
      });
    }
    if (!updates.size) return radar;
    const next = {
      ...radar,
      candidates: candidates.map((candidate) => updates.has(candidate.id) ? { ...candidate, ...updates.get(candidate.id) } : candidate),
      updatedAt: now
    };
    await writeRadarState(next);
    await audit.record("us_company.radar.native_reconcile", { actor: "US radar", changed: updates.size });
    return next;
  }

  async function resetStaleRunningCandidates(radar = {}) {
    const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
    if (!candidates.length) return radar;
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    let changed = 0;
    const nextCandidates = candidates.map((candidate) => {
      if (isPublishedOrLinkedCandidate(candidate) && candidate.enrichmentStatus !== "succeeded") {
        changed += 1;
        return completeCandidateEnrichment(candidate, { now });
      }
      if (candidate.ingestStatus === "running"
        && !candidate.ingestJobId
        && isStaleRunningCandidate(candidate, nowMs, STALE_RUNNING_CANDIDATE_MS)) {
        changed += 1;
        return {
          ...candidate,
          ...failCandidatePublishAttempt(
            candidate,
            new Error("US radar 原生发布超过 30 分钟未完成，已保留 checkpoint 并转入受限重试。"),
            radar.config,
            now
          ),
          updatedAt: now
        };
      }
      if (/^archived/.test(String(candidate.status || ""))
        || candidate.enrichmentStatus !== "running"
        || !isStaleRunningCandidate(candidate, nowMs, resolveEnrichmentRecoveryMs(candidate, radar.config))) return candidate;
      changed += 1;
      return recoverInterruptedCandidateEnrichment(
        candidate,
        new Error("US radar 整理超过本次时间预算仍未完成，已自动清理中断状态并保留本次尝试额度。"),
        { now }
      );
    });
    if (!changed) return radar;
    const next = { ...radar, candidates: nextCandidates, updatedAt: now };
    await writeRadarState(next);
    await audit.record("us_company.radar.reset_stuck", { actor: "US radar", changed, reason: "running timeout" });
    return next;
  }

  async function reconcileCandidateWorkflowStates(radar = {}) {
    const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
    if (!candidates.length) return radar;
    const nextCandidates = candidates.map(reconcileCandidateWorkflowState);
    const changed = countChangedWorkflowCandidates(candidates, nextCandidates);
    if (!changed) return radar;
    const next = { ...radar, candidates: nextCandidates, updatedAt: new Date().toISOString() };
    await writeRadarState(next);
    await audit.record("us_company.radar.workflow_reconcile", {
      actor: "US radar",
      changed,
      reason: "restore current decision and terminal status"
    });
    return next;
  }

  async function resolveCompletedIngestResultForCandidate(candidate = {}, jobResult = {}, jobId = "") {
    const result = normalizeCompletedIngestResult(jobResult, jobId);
    if (result.ok && result.companyId) return result;
    const entry = await findGeneratedEntryForCandidate(candidate, result);
    if (!entry?.id) return result;
    return {
      ...result,
      ok: true,
      error: "",
      companyId: entry.id,
      entryTitle: entry.title || result.entryTitle || result.companyName || "",
      companyName: result.companyName || entry.title || result.entryTitle || ""
    };
  }

  async function findGeneratedEntryForCandidate(candidate = {}, result = {}) {
    const targets = collectCandidateLookupNames(candidate, result);
    if (!targets.size) return null;
    return findGeneratedEntryForCandidateFromEntries(candidate, result, await readGeneratedUsCompanyEntries());
  }

  function findGeneratedEntryForCandidateFromEntries(candidate = {}, result = {}, entries = []) {
    const ids = new Set([candidate.id, candidate.linkedEntryId, candidate.publishedUsCompanyId, result.companyId].map((value) => String(value || "").trim()).filter(Boolean));
    const byId = entries.find((entry) => ids.has(String(entry.id || "").trim()));
    if (byId) return byId;
    const targets = collectCandidateLookupNames(candidate, result);
    if (!targets.size) return null;
    return entries.find((entry) => entryMatchesLookupNames(entry, targets)) || null;
  }

  return {
    findGeneratedEntryForCandidate,
    findGeneratedEntryForCandidateFromEntries,
    reconcileCandidateWorkflowStates,
    reconcileIngestJobs,
    reconcileIngestJobsAction,
    resetStaleRunningCandidates
  };
}

function isPublishedOrLinkedCandidate(candidate = {}) {
  return Boolean(
    candidate.publishedEntryId
    || candidate.publishedUsCompanyId
    || /^published/i.test(String(candidate.status || ""))
    || (candidate.linkedEntryId && (
      /^linked/i.test(String(candidate.status || ""))
      || candidate.matchStatus === "linked_existing"
    ))
  );
}

function isStaleRunningCandidate(candidate = {}, nowMs = Date.now(), staleMs = STALE_RUNNING_CANDIDATE_MS) {
  const updatedMs = Date.parse(candidate.enrichmentStartedAt || candidate.ingestStartedAt || candidate.updatedAt || candidate.discoveredAt || candidate.firstSeenAt || "");
  return !Number.isFinite(updatedMs) || nowMs - updatedMs > staleMs;
}

function resolveEnrichmentRecoveryMs(candidate = {}, config = {}) {
  return resolveEnrichmentTimeBudget(candidate, config).totalTimeoutMs + ENRICHMENT_RECOVERY_GRACE_MS;
}

function normalizeCompletedIngestResult(result = {}, jobId = "") {
  const value = result && typeof result === "object" ? result : {};
  return {
    ok: Boolean(value.ok),
    error: value.error || "",
    companyId: value.companyId || value.publishedUsCompanyId || value.usCompanyId || "",
    entryTitle: value.entryTitle || value.companyName || "",
    companyName: value.companyName || value.entryTitle || "",
    autoApproved: Boolean(value.autoApproved),
    jobId
  };
}

function isCandidatePublishedToUsCompany(candidate = {}, companyId = "") {
  const id = String(companyId || "").trim();
  if (!id) return false;
  return [candidate.publishedUsCompanyId, candidate.usCompanyId, candidate.id].some((value) => String(value || "").trim() === id);
}

function countChangedIngestCandidates(before = [], after = []) {
  const beforeById = new Map((Array.isArray(before) ? before : []).map((item) => [item.id, item]));
  return (Array.isArray(after) ? after : []).filter((item) => {
    const previous = beforeById.get(item.id);
    return previous && (
      previous.status !== item.status
      || previous.enrichmentStatus !== item.enrichmentStatus
      || previous.ingestStatus !== item.ingestStatus
      || previous.publishedEntryId !== item.publishedEntryId
      || previous.publishedUsCompanyId !== item.publishedUsCompanyId
      || previous.ingestError !== item.ingestError
      || previous.enrichmentError !== item.enrichmentError
      || decisionSignature(previous) !== decisionSignature(item)
    );
  }).length;
}

function countChangedWorkflowCandidates(before = [], after = []) {
  const beforeById = new Map((Array.isArray(before) ? before : []).map((item) => [item.id, item]));
  return (Array.isArray(after) ? after : []).filter((item) => {
    const previous = beforeById.get(item.id);
    return previous && (
      previous.status !== item.status
      || previous.matchStatus !== item.matchStatus
      || decisionSignature(previous) !== decisionSignature(item)
    );
  }).length;
}

function decisionSignature(candidate = {}) {
  return JSON.stringify(candidate.automationDecision || null);
}

module.exports = {
  countChangedIngestCandidates,
  countChangedWorkflowCandidates,
  createUsCompanyAdminIngestReconcileService,
  isCandidatePublishedToUsCompany,
  normalizeCompletedIngestResult
};
