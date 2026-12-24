"use strict";

const {
  normalizeCompanyName,
  collectCapacityOccupyingRadarIngestJobs
} = require("./auto-ingest-utils.js");
const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");

const STALE_AUTO_INGEST_MS = 30 * 60 * 1000;

function createRadarAutoIngestCleanupService(deps = {}) {
  const jobStore = deps.jobStore;
  const recoveryService = deps.recoveryService;
  const readReconciledState = deps.readReconciledState;
  const persistCandidate = deps.persistCandidate;
  const scheduleCandidateAutoIngestRetry = deps.scheduleCandidateAutoIngestRetry;
  const audit = deps.audit;
  const log = deps.log || (() => {});
  const processStartedAtMs = Number(deps.processStartedAtMs || Date.now());
  const now = deps.nowMs || Date.now;

  async function cancelConfirmedJobs(ids, message, expectedStatuses = ["queued", "running"], recoveryAction = "queue-rebalance") {
    const result = await jobStore.cancelIngestJobs(ids, message, { expectedStatuses: recoveryService?.enabled ? ["queued"] : expectedStatuses, ...(recoveryService?.enabled ? { recoveryAction } : {}) });
    if (!result?.ok || !Array.isArray(result.cancelledIds)) {
      throw Object.assign(new Error(`${result?.error ? `${result.error}；` : ""}任务取消未返回可确认的结果；保留候选原状态`), {
        code: result?.code || "RADAR_CANCELLATION_UNCONFIRMED"
      });
    }
    return new Set(result.cancelledIds.filter(id => ids.has(id)));
  }

  async function cleanupStaleQueuedRadarJobs(config = {}) {
    const jobs = await jobStore.readIngestJobSummaries({
      radarOnly: true,
      statuses: ["queued"],
      limit: 500
    });
    const currentNowMs = resolveNowMs(now);
    const staleMs = Math.max(60 * 1000, Number(config.autoIngestQueueStaleMs || STALE_AUTO_INGEST_MS));
    const staleJobs = jobs.filter((job) => isStaleQueuedRadarJob(job, currentNowMs, staleMs));
    if (!staleJobs.length) return 0;
    const requestedIds = new Set(staleJobs.map((job) => String(job.id || "")).filter(Boolean));
    const reason = `融资雷达入库任务排队超过 ${formatMinutes(staleMs)}，已自动取消并进入有界重试。`;
    const cancelledIds = await cancelConfirmedJobs(requestedIds, reason, ["queued"], "queue-stalled");
    if (recoveryService?.enabled) {
      await recoveryService.recover(config);
      return cancelledIds.size;
    }
    if (!cancelledIds.size) return 0;
    const state = await readReconciledState();
    const candidates = Array.isArray(state.financingRadar?.candidates) ? state.financingRadar.candidates : [];
    let scheduled = 0;
    let failed = 0;
    for (const candidate of candidates) {
      if (!cancelledIds.has(String(candidate.autoIngestJobId || ""))) continue;
      try {
        await scheduleCandidateAutoIngestRetry(candidate, reason, config, { category: "queue-stalled" });
        scheduled += 1;
      } catch (error) {
        failed += 1;
        await audit.record("financing.radar.ingest.queue_recovery_failed", {
          actor: "融资雷达后台",
          candidateId: candidate.id || "",
          companyName: candidate.companyName || "",
          jobId: candidate.autoIngestJobId || "",
          reason: error?.message || String(error)
        });
      }
    }
    await audit.record("financing.radar.ingest.queue_stalled", {
      actor: "融资雷达后台",
      cancelled: cancelledIds.size,
      scheduled,
      failed,
      staleMs,
      jobIds: Array.from(cancelledIds)
    });
    log(`recovered stale queued radar jobs: cancelled=${cancelledIds.size} scheduled=${scheduled} failed=${failed}`);
    return cancelledIds.size;
  }

  async function cleanupDuplicateActiveRadarJobs(config = {}) {
    const jobs = await jobStore.readIngestJobSummaries({
      radarOnly: true,
      statuses: ["queued", "running"],
      limit: 100
    });
    const activeByCompany = new Map();
    for (const job of jobs) {
      if (!isActiveRadarJob(job)) continue;
      const company = normalizeCompanyName(job.payload?.companyName || job.payload?.entryName || "");
      if (!company) continue;
      if (!activeByCompany.has(company)) activeByCompany.set(company, []);
      activeByCompany.get(company).push(job);
    }
    let cancelledIds = new Set();
    for (const group of activeByCompany.values()) {
      if (group.length <= 1) continue;
      const keep = chooseRadarJobToKeep(group);
      for (const job of group) {
        if (job.id !== keep.id) cancelledIds.add(job.id);
      }
    }
    if (!cancelledIds.size) return 0;
    cancelledIds = await cancelConfirmedJobs(cancelledIds, "同公司已有融资雷达入库任务在队列中，已自动取消重复任务。");
    if (recoveryService?.enabled) {
      await recoveryService.recover(config);
      return cancelledIds.size;
    }
    if (!cancelledIds.size) return 0;
    await resetCandidatesForCancelledRadarJobs(
      cancelledIds,
      "同公司已有融资雷达入库任务，重复任务已取消，候选已退回队列。"
    );
    await audit.record("financing.radar.ingest.dedup", { actor: "融资雷达后台", cancelled: cancelledIds.size });
    log(`cancelled duplicate radar ingest jobs: ${Array.from(cancelledIds).join(", ")}`);
    return cancelledIds.size;
  }

  async function cleanupExcessActiveRadarJobs(maxActive = 1, config = {}) {
    const limit = Math.max(1, Number(maxActive || 1));
    const jobs = await jobStore.readIngestJobSummaries({
      radarOnly: true,
      statuses: ["queued", "running"],
      limit: 100
    });
    const activeRadarJobs = collectCapacityOccupyingRadarIngestJobs(jobs).sort(compareRadarAdmissionOrder);
    const keepIds = new Set();
    let cancelledIds = new Set();
    for (const job of activeRadarJobs) {
      if (keepIds.size < limit) {
        keepIds.add(job.id);
        continue;
      }
      if (job.status === "queued") cancelledIds.add(job.id);
    }
    if (!cancelledIds.size) return 0;
    const message = "融资雷达入库队列超过后台上限，已退回候选池，稍后自动重新入队。";
    cancelledIds = await cancelConfirmedJobs(cancelledIds, message, ["queued"]);
    if (recoveryService?.enabled) {
      await recoveryService.recover(config);
      return cancelledIds.size;
    }
    if (!cancelledIds.size) return 0;
    await resetCandidatesForCancelledRadarJobs(cancelledIds, message);
    await audit.record("financing.radar.ingest.backpressure", { actor: "融资雷达后台", cancelled: cancelledIds.size, maxActive: limit });
    log(`cancelled excess radar ingest jobs: ${Array.from(cancelledIds).join(", ")}`);
    return cancelledIds.size;
  }

  async function cleanupStaleAutoIngestRuns(config = {}) {
    const state = await readReconciledState();
    const candidates = Array.isArray(state.financingRadar?.candidates) ? state.financingRadar.candidates : [];
    // Capacity accounting is not evidence of job absence. Resolve exact bindings,
    // including terminal jobs whose results still belong to the reconciler.
    const ids = [...new Set(candidates.filter(candidate => candidate.autoIngestStatus === "running")
      .map(candidate => String(candidate.autoIngestJobId || "")).filter(Boolean))];
    const existingJobIds = new Set();
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100);
      const jobs = await jobStore.readIngestJobSummaries({ ids: batch, limit: batch.length });
      for (const job of jobs) existingJobIds.add(String(job.id));
    }
    const nowMs = resolveNowMs(now);
    const staleCandidates = candidates.flatMap((candidate) => {
      if (candidate.autoIngestStatus !== "running") return [];
      if (candidate.autoIngestJobId && existingJobIds.has(String(candidate.autoIngestJobId))) return [];
      const startedAt = Date.parse(candidate.autoIngestAt || "");
      const orphanedByRestart = Number.isFinite(startedAt) && startedAt < processStartedAtMs - 1000;
      const stale = !Number.isFinite(startedAt) || orphanedByRestart || nowMs - startedAt > STALE_AUTO_INGEST_MS;
      if (!stale) return [];
      return [{
        candidate,
        reason: orphanedByRestart
          ? "服务重启后发现入库状态遗留，已自动清理卡住状态，可重新排队。"
          : "后台入库超过 30 分钟未完成，已自动清理卡住状态，可重新排队。"
      }];
    });
    if (!staleCandidates.length) return state;
    if (typeof scheduleCandidateAutoIngestRetry !== "function") {
      throw new Error("融资雷达卡住任务缺少统一重试调度服务");
    }
    let scheduled = 0;
    let failed = 0;
    for (const item of staleCandidates) {
      try {
        await scheduleCandidateAutoIngestRetry(item.candidate, item.reason, config);
        scheduled += 1;
      } catch (error) {
        failed += 1;
        await audit.record("financing.radar.reset_stuck.failure", {
          actor: "融资雷达后台",
          candidateId: item.candidate.id || "",
          companyName: item.candidate.companyName || "",
          reason: error?.message || String(error)
        });
      }
    }
    await audit.record("financing.radar.reset_stuck", {
      actor: "融资雷达后台",
      changed: staleCandidates.length,
      scheduled,
      failed,
      reason: "auto-ingest timeout"
    });
    return readReconciledState();
  }

  async function resetCandidatesForCancelledRadarJobs(cancelledIds, message) {
    if (!cancelledIds?.size) return;
    const latest = await readReconciledState();
    const candidates = Array.isArray(latest.financingRadar?.candidates) ? latest.financingRadar.candidates : [];
    for (const candidate of candidates) {
      if (!cancelledIds.has(String(candidate.autoIngestJobId || ""))) continue;
      await persistCandidate(candidate, {
        autoIngestStatus: "",
        autoIngestJobId: "",
        autoIngestError: message,
        autoIngestNextRetryAt: "",
        ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.EVIDENCE_READY)
      });
    }
  }

  return {
    cleanupDuplicateActiveRadarJobs,
    cleanupExcessActiveRadarJobs,
    cleanupStaleQueuedRadarJobs,
    cleanupStaleAutoIngestRuns
  };
}

function isStaleQueuedRadarJob(job = {}, nowMs, staleMs) {
  if (!isActiveRadarJob(job) || job.status !== "queued") return false;
  const queuedAt = Date.parse(job.updatedAt || job.createdAt || job.startedAt || "");
  return Number.isFinite(queuedAt) && nowMs - queuedAt >= staleMs;
}

function resolveNowMs(now) {
  const value = typeof now === "function" ? Number(now()) : Number(now);
  return Number.isFinite(value) ? value : Date.now();
}

function formatMinutes(ms) {
  return `${Math.max(1, Math.ceil(Number(ms || 0) / 60000))} 分钟`;
}

function compareRadarAdmissionOrder(left, right) {
  const statusScore = (job) => job.status === "running" ? 0 : 1;
  const scoreDiff = statusScore(left) - statusScore(right);
  if (scoreDiff) return scoreDiff;
  const leftCreated = Date.parse(left.createdAt || left.startedAt || left.updatedAt || "");
  const rightCreated = Date.parse(right.createdAt || right.startedAt || right.updatedAt || "");
  if (Number.isFinite(leftCreated) && Number.isFinite(rightCreated) && leftCreated !== rightCreated) return leftCreated - rightCreated;
  return String(left.id || "").localeCompare(String(right.id || ""));
}

function isActiveRadarJob(job = {}) {
  if (job?.type !== "ingest-materials") return false;
  if (!["queued", "running"].includes(String(job.status || ""))) return false;
  const payload = job.payload || {};
  return payload.uploader === "融资雷达后台"
    || payload.channel === "融资雷达"
    || String(job.id || "").startsWith("job_financing_radar_");
}

function chooseRadarJobToKeep(jobs = []) {
  return jobs.slice().sort((left, right) => {
    const statusScore = (job) => job.status === "running" ? 0 : 1;
    const scoreDiff = statusScore(left) - statusScore(right);
    if (scoreDiff) return scoreDiff;
    const leftUpdated = Date.parse(left.updatedAt || left.startedAt || left.createdAt || "");
    const rightUpdated = Date.parse(right.updatedAt || right.startedAt || right.createdAt || "");
    if (Number.isFinite(leftUpdated) && Number.isFinite(rightUpdated) && leftUpdated !== rightUpdated) return rightUpdated - leftUpdated;
    return String(left.id || "").localeCompare(String(right.id || ""));
  })[0] || {};
}

module.exports = {
  STALE_AUTO_INGEST_MS,
  createRadarAutoIngestCleanupService,
  isStaleQueuedRadarJob
};
