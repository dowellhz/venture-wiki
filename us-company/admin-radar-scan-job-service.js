"use strict";

const { Result } = require("../shared/result.js");

function createUsCompanyRadarScanJobService({
  runAction,
  startBackgroundJob = null,
  createJobId = (action = "scan") => action === "scan"
    ? `job_us_company_scan_${Date.now().toString(36)}`
    : `job_us_company_radar_${action.replace(/[^a-z0-9]+/gi, "_")}_${Date.now().toString(36)}`
} = {}) {
  let activeJob = null;

  async function dispatch(payload = {}) {
    if (typeof runAction !== "function") return Result.fail("US radar action service required");
    const action = String(payload.action || "").trim();
    if (!isBackgroundAction(action) || typeof startBackgroundJob !== "function") {
      return runAction(payload);
    }
    const actionKey = buildActionKey(payload);
    if (activeJob) {
      return activeJob.actionKey === actionKey
        ? buildAcceptedResult({ action, jobId: activeJob.jobId, duplicate: true, payload })
        : buildBusyResult({ action, activeJob, payload });
    }

    const jobId = createJobId(action);
    activeJob = { action, actionKey, jobId };
    try {
      const accepted = startBackgroundJob(jobId, async () => {
        try {
          return await runAction(payload);
        } finally {
          if (activeJob?.jobId === jobId) activeJob = null;
        }
      }, {
        type: action === "scan" ? "us-company-radar-scan" : "us-company-radar-action",
        payload: buildPersistedPayload(payload)
      });
      if (accepted?.ok === false) activeJob = null;
      return accepted?.ok === false
        ? accepted
        : { ...buildAcceptedResult({ action, jobId, duplicate: Boolean(accepted?.duplicate), payload }), ...accepted };
    } catch (error) {
      activeJob = null;
      return Result.fail(error);
    }
  }

  function buildAcceptedResult({ action, jobId, duplicate = false, payload = {} }) {
    return {
      ok: true,
      accepted: true,
      ...(duplicate ? { duplicate: true } : {}),
      action,
      jobId,
      status: "running",
      message: backgroundMessage(action, { duplicate, payload })
    };
  }

  function buildBusyResult({ action, activeJob: runningJob }) {
    return {
      ok: true,
      accepted: false,
      busy: true,
      action,
      jobId: runningJob.jobId,
      status: "running",
      message: "另一个 US 雷达长任务正在后台运行；为避免候选状态互相覆盖，本次操作未启动，请稍后重试。"
    };
  }

  return { dispatch };
}

const BACKGROUND_ACTIONS = new Set([
  "scan",
  "add-company",
  "enrich-candidate",
  "submit-evidence-urls",
  "enrich-pending"
]);

function isBackgroundAction(action = "") {
  return BACKGROUND_ACTIONS.has(String(action || "").trim());
}

function buildActionKey(payload = {}) {
  const action = String(payload.action || "").trim();
  const target = action === "add-company"
    ? String(payload.companyName || payload.name || "").trim().toLowerCase()
    : String(payload.candidateId || "").trim();
  return `${action}:${target}`;
}

function buildPersistedPayload(payload = {}) {
  return {
    action: String(payload.action || "").trim(),
    actor: payload.actor || "US radar",
    ...(payload.candidateId ? { candidateId: String(payload.candidateId) } : {}),
    ...(payload.companyName ? { companyName: String(payload.companyName) } : {})
  };
}

function backgroundMessage(action, { duplicate = false, payload = {} } = {}) {
  if (duplicate) return "该任务正在后台运行，请稍后刷新查看结果。";
  if (action === "scan") return "已开始在后台发现新公司，请稍后刷新查看结果。";
  if (action === "add-company") return `已开始在后台收集并处理 ${payload.companyName || "该公司"}，请稍后刷新查看结果。`;
  if (action === "submit-evidence-urls") return "已开始在后台读取补充来源并重新核验候选，请稍后刷新查看结果。";
  if (action === "enrich-pending") return "已开始在后台处理待补证候选，请稍后刷新查看结果。";
  return "已开始在后台补证和核验候选，请稍后刷新查看结果。";
}

module.exports = { createUsCompanyRadarScanJobService };
