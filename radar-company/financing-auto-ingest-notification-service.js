"use strict";

const { findRadarCompanyEntry } = require("./state.js");
const { describeError, cleanCell, normalizeCompanyName } = require("./auto-ingest-utils.js");
const {
  claimRadarFeishuNotificationState,
  completeRadarFeishuNotificationState,
  normalizeRadarFeishuCompanyKey
} = require("./feishu-notify-dedupe.js");
const { createRadarFeishuNotifier } = require("./feishu-notifier.js");

function createRadarAutoIngestNotificationService(deps = {}) {
  const jobStore = deps.jobStore;
  const readReconciledState = deps.readReconciledState;
  const writeRadarState = deps.writeRadarState;
  const audit = deps.audit;
  const normalizeCompletedIngestResult = deps.normalizeCompletedIngestResult;
  const claimFinancingRadarNotification = deps.claimFinancingRadarNotification;
  const completeFinancingRadarNotification = deps.completeFinancingRadarNotification;
  const seedFinancingRadarNotificationClaims = deps.seedFinancingRadarNotificationClaims;
  let notificationClaimsSeeded = false;
  const { notifyRadarJobFeishuOnce } = createRadarFeishuNotifier({
    fetchImpl: deps.fetchImpl,
    findEntryById: deps.findEntryById || (async () => null),
    claimNotification: claimRadarJobFeishuNotification,
    markNotified: markRadarJobFeishuNotified,
    internalApiHeaders: deps.internalApiHeaders || ((headers = {}) => headers),
    normalizeCompanyKey: normalizeRadarFeishuCompanyKey,
    describeError
  });

  async function notifyCompletedRadarJobs(config) {
    if (!config.feishuNotifyEnabled) return { completed: 0, failed: 0 };
    const state = await readReconciledState();
    await seedLegacyNotificationClaims(state.financingRadar || {});
    const jobs = await findUnnotifiedCompletedJobs(state);
    let completed = 0;
    let failed = 0;
    for (const summaryJob of jobs) {
      const job = await jobStore.readIngestJob(summaryJob.id, { hydrateResult: true }) || summaryJob;
      if (!isCompletedPublishedRadarJob(job, state)) continue;
      const normalized = normalizeCompletedIngestResult(job.result, job.id);
      const ingestResult = resolvePublishedRadarIngestResult(job, normalized, state);
      const candidate = buildCandidateFromRadarJob(job, ingestResult);
      const notifyResult = await safeNotify(candidate, ingestResult, config);
      await audit.record("financing.radar.feishu.notify", {
        actor: "融资雷达后台",
        companyName: candidate.companyName,
        entryId: ingestResult.entryId,
        jobId: job.id,
        deliveryStatus: notifyResult.deliveryStatus || "uncertain",
        sent: notifyResult.sent || 0,
        failed: notifyResult.failed || 0,
        skipped: notifyResult.skipped || 0,
        error: notifyResult.error || ""
      });
      if (notifyResult.deliveryStatus === "notified" || notifyResult.alreadyNotified) completed += 1;
      else failed += 1;
    }
    return { completed, failed };
  }

  async function findUnnotifiedCompletedJobs(state) {
    const usesDurableClaims = typeof claimFinancingRadarNotification === "function";
    const notifiedJobIds = new Set(!usesDurableClaims && Array.isArray(state.financingRadar?.feishuNotifiedJobIds)
      ? state.financingRadar.feishuNotifiedJobIds.map((item) => String(item || "")).filter(Boolean)
      : []);
    const notifiedCompanyKeys = new Set(!usesDurableClaims && Array.isArray(state.financingRadar?.feishuNotifiedCompanyKeys)
      ? state.financingRadar.feishuNotifiedCompanyKeys.map((item) => normalizeCompanyName(item)).filter(Boolean)
      : []);
    const retainedClaims = !usesDurableClaims && Array.isArray(state.financingRadar?.feishuNotifyClaims)
      ? state.financingRadar.feishuNotifyClaims : [];
    const claimedJobIds = new Set(retainedClaims.map(claim => String(claim.jobId || "")).filter(Boolean));
    const claimedCompanyKeys = new Set(retainedClaims.map(claim => normalizeCompanyName(claim.companyKey || "")).filter(Boolean));
    const selectedCompanyKeys = new Set();
    return (await jobStore.readIngestJobSummaries({ radarOnly: true, statuses: ["completed"], limit: 100,
      order: "oldest", excludeRadarNotificationClaims: true }))
      .filter((job) => !notifiedJobIds.has(String(job.id || "")) && !claimedJobIds.has(String(job.id || "")))
      .filter((job) => {
        const companyKey = radarJobCompanyKey(job);
        if (!companyKey) return true;
        if (notifiedCompanyKeys.has(companyKey) || claimedCompanyKeys.has(companyKey) || selectedCompanyKeys.has(companyKey)) return false;
        selectedCompanyKeys.add(companyKey);
        return true;
      })
      .sort((left, right) => timestamp(left) - timestamp(right))
      .slice(0, 5);
  }

  async function safeNotify(candidate, ingestResult, config) {
    return notifyRadarJobFeishuOnce(candidate, ingestResult, config).catch((error) => ({
      ok: false,
      total: 0,
      sent: 0,
      failed: 1,
      skipped: 0,
      error: describeError(error)
    }));
  }

  async function markRadarJobFeishuNotified(jobId, notifyResult, companyKey = "", claim = {}) {
    const idValue = String(jobId || "").trim();
    const normalizedCompanyKey = normalizeRadarFeishuCompanyKey(companyKey);
    if (!idValue && !normalizedCompanyKey) return;
    if (typeof completeFinancingRadarNotification === "function") {
      const completed = await completeFinancingRadarNotification({
        jobId: idValue,
        companyKey: normalizedCompanyKey,
        notifyResult,
        notified: notifyResult.deliveryStatus === "notified",
        deliveryStatus: notifyResult.deliveryStatus || "uncertain",
        claimId: claim.claimId || ""
      });
      if (!completed?.ok) throw new Error(completed?.error || "融资雷达通知 claim 完成失败");
      return;
    }
    const latest = await readReconciledState();
    const nextRadar = completeRadarFeishuNotificationState(latest.financingRadar || {}, {
      jobId: idValue,
      companyKey: normalizedCompanyKey,
      notifyResult,
      notified: notifyResult.deliveryStatus === "notified",
      deliveryStatus: notifyResult.deliveryStatus || "uncertain"
    });
    try {
      await writeRadarState(nextRadar);
    } catch (error) {
      await audit.record("financing.radar.feishu.notify_legacy_mirror_failure", {
        actor: "融资雷达后台",
        jobId: idValue,
        companyKey: normalizedCompanyKey,
        reason: describeError(error)
      });
      throw error;
    }
  }

  async function claimRadarJobFeishuNotification(jobId, companyKey = "") {
    const idValue = String(jobId || "").trim();
    const normalizedCompanyKey = normalizeRadarFeishuCompanyKey(companyKey);
    if (!idValue && !normalizedCompanyKey) return { claimed: false, alreadyNotified: false, reason: "missing-key" };
    if (typeof claimFinancingRadarNotification === "function") {
      const durableClaim = await claimFinancingRadarNotification({
        jobId: idValue,
        companyKey: normalizedCompanyKey
      });
      if (!durableClaim?.ok) throw new Error(durableClaim?.error || "融资雷达通知 claim 抢占失败");
      return durableClaim;
    }
    const latest = await readReconciledState();
    const claim = claimRadarFeishuNotificationState(latest.financingRadar || {}, {
      jobId: idValue,
      companyKey: normalizedCompanyKey
    });
    if (!claim.claimed) return claim;
    await writeRadarState(claim.financingRadar);
    return claim;
  }

  async function seedLegacyNotificationClaims(financingRadar) {
    if (notificationClaimsSeeded || typeof seedFinancingRadarNotificationClaims !== "function") return;
    const result = await seedFinancingRadarNotificationClaims(financingRadar);
    if (!result?.ok) throw new Error(result?.error || "融资雷达历史通知 claim 迁移失败");
    notificationClaimsSeeded = true;
  }

  return { notifyCompletedRadarJobs, notifyRadarJobFeishuOnce, safeNotify };
}

function radarJobCompanyKey(job = {}) {
  const payload = job.payload || {};
  const result = job.result || {};
  return normalizeCompanyName(payload.companyName || payload.entryName || result.companyName || result.entryTitle || "");
}

function isCompletedAutoApprovedRadarJob(job = {}) {
  if (job?.type !== "ingest-materials" || job.status !== "completed") return false;
  const payload = job.payload || {};
  const radar = payload.uploader === "融资雷达后台" || payload.channel === "融资雷达"
    || String(job.id || "").startsWith("job_financing_radar_");
  return radar && job.result?.ok === true && job.result?.autoApproved === true && Boolean(job.result?.entryId);
}

function isCompletedPublishedRadarJob(job = {}, state = {}) {
  if (isCompletedAutoApprovedRadarJob(job)) return true;
  if (job?.type !== "ingest-materials" || job.status !== "completed") return false;
  const payload = job.payload || {};
  const radar = payload.uploader === "融资雷达后台" || payload.channel === "融资雷达"
    || String(job.id || "").startsWith("job_financing_radar_");
  return radar && job.result?.ok === true && Boolean(findPublishedRadarEntryForJob(job, job.result || {}, state));
}

function resolvePublishedRadarIngestResult(job = {}, ingestResult = {}, state = {}) {
  if (ingestResult.autoApproved && ingestResult.entryId) return ingestResult;
  const entry = findPublishedRadarEntryForJob(job, ingestResult, state);
  if (!entry?.id) return ingestResult;
  return {
    ...ingestResult,
    entryId: entry.id,
    entryTitle: entry.title || ingestResult.entryTitle,
    companyName: entry.title || ingestResult.companyName,
    autoApproved: true,
    updatedExisting: true
  };
}

function findPublishedRadarEntryForJob(job = {}, result = {}, state = {}) {
  const companyName = cleanCell(
    job.payload?.companyName || job.payload?.entryName || result.companyName || result.entryTitle || ""
  );
  if (!companyName) return null;
  const hasPublishedPipeline = (state.pipeline || []).some((item) => (
    item?.status === "已发布" && String(item.title || "").includes(companyName) && /融资雷达/.test(String(item.title || ""))
  ));
  if (!hasPublishedPipeline) return null;
  return findRadarCompanyEntry(companyName, state.entries || []);
}

function buildCandidateFromRadarJob(job = {}, ingestResult = {}) {
  const payload = job.payload || {};
  const material = Array.isArray(payload.materials) ? payload.materials[0] || {} : {};
  return {
    companyName: payload.companyName || payload.entryName || ingestResult.companyName || ingestResult.entryTitle || "",
    summary: material.text || "",
    sourceUrl: material.path || "",
    sourceTitle: material.title || "融资雷达候选",
    round: "",
    amount: "",
    investors: ""
  };
}

function timestamp(job) {
  const value = Date.parse(job.updatedAt || job.completedAt || "");
  return Number.isFinite(value) ? value : 0;
}

module.exports = { createRadarAutoIngestNotificationService };
