"use strict";

const { buildOperationRunActions } = require("./operation-run-action-builder.js");
const { deriveJobOutcome } = require("../storage/jobs/job-state-machine.js");

const SOURCE = Object.freeze({
  JOB: "job",
  WIKI_LINT: "wiki_lint",
  FINANCING_RADAR: "financing_radar",
  US_COMPANY_RADAR: "us_company_radar",
  BATCH_INGEST: "batch_ingest",
  CONTENT_RELATION: "content_relation"
});

function adaptJobRuns(status = {}, context = {}) {
  const active = Array.isArray(status.activeJobs) ? status.activeJobs : [];
  const completed = Array.isArray(status.completedJobs) ? status.completedJobs : [];
  return [...active, ...completed].map((job) => adaptJobRun(job, context));
}

function adaptJobRun(job = {}, context = {}) {
  const nativeId = text(job.jobId || job.id);
  const state = normalizeState(job.status);
  const outcome = normalizeJobOutcome(job, state);
  const progress = normalizeProgress(job.progress || job.lastProgress);
  const title = jobTitle(job, context.radarCompanyByJobId);
  const message = jobMessage(job, { state, outcome, progress });
  const entryTitle = text(job.result?.entryTitle || job.payload?.entryName || job.payload?.companyName);
  return operationRun({
    source: SOURCE.JOB,
    nativeId,
    kind: "background_job",
    type: text(job.type) || "background-job",
    title,
    state,
    outcome,
    blocking: outcome === "draft_blocked" || outcome === "publish_failed",
    message,
    startedAt: job.startedAt,
    updatedAt: progress.updatedAt || job.completedAt || job.startedAt,
    finishedAt: job.completedAt,
    progress,
    events: normalizeProgressEvents(job.progressEvents, progress),
    actions: buildOperationRunActions({
      entryId: job.result?.entryId || job.payload?.entryId,
      entryTitle,
      draftId: job.result?.draftId,
      outcome,
      sourceView: jobDomainView(job),
      cancelJobId: state === "running" && job.persisted !== true ? nativeId : ""
    }),
    metrics: compactObject({
      persisted: job.persisted === true,
      resumed: job.resumed === true,
      resumable: job.resumable === true,
      cancelable: state === "running" ? job.persisted !== true : undefined,
      executionControl: state === "running"
        ? (job.persisted === true ? "external_or_recovery" : "local_process")
        : undefined,
      version: numberOrUndefined(job.version)
    })
  });
}

function adaptLintRuns(status = {}) {
  return (Array.isArray(status.lintRuns) ? status.lintRuns : []).map((run) => {
    const summary = run.summary || {};
    const state = lintState(run.status);
    return operationRun({
      source: SOURCE.WIKI_LINT,
      nativeId: text(run.id),
      kind: "quality_run",
      type: "wiki-lint",
      title: `Wiki Lint · ${lintModeLabel(run.mode || summary.mode)}`,
      state,
      outcome: state === "failed" ? "execution_failed" : text(run.status) || "completed",
      blocking: state === "failed",
      message: lintMessage(summary, run),
      startedAt: run.startedAt,
      updatedAt: run.finishedAt || run.startedAt,
      finishedAt: run.finishedAt,
      progress: {},
      events: [event({
        at: run.finishedAt || run.startedAt,
        stage: "quality-gate",
        status: state,
        message: lintMessage(summary, run)
      })],
      actions: buildOperationRunActions({ sourceView: "admin" }),
      metrics: compactObject({
        healthScore: numberOrUndefined(summary.healthScore),
        open: numberOrUndefined(summary.open),
        resolved: numberOrUndefined(summary.resolved),
        findingsCreated: numberOrUndefined(summary.findingsCreated),
        autoApplyAttempted: numberOrUndefined(summary.autoApplyAttempted),
        autoApplySucceeded: numberOrUndefined(summary.autoApplySucceeded),
        autoApplyFailed: numberOrUndefined(summary.autoApplyFailed)
      })
    });
  });
}

function adaptRadarRuns(status = {}) {
  const radar = status.financingRadar || status;
  const runs = (Array.isArray(radar.runs) ? radar.runs : []).map((run) => {
    const state = run.status === "succeeded" ? "completed" : normalizeState(run.status);
    const message = radarMessage(run);
    return operationRun({
      source: SOURCE.FINANCING_RADAR,
      nativeId: text(run.id),
      kind: "radar_scan",
      type: "financing-radar",
      title: `中文融资雷达 · ${radarReasonLabel(run.reason)}`,
      state,
      outcome: state === "failed" ? "execution_failed" : text(run.status) || "completed",
      blocking: state === "failed",
      message,
      startedAt: run.startedAt || run.at,
      updatedAt: run.finishedAt || run.at || run.startedAt,
      finishedAt: run.finishedAt,
      progress: {},
      events: [event({
        at: run.finishedAt || run.at || run.startedAt,
        stage: "radar-scan",
        status: state,
        message
      })],
      actions: buildOperationRunActions({ sourceView: "radar" }),
      metrics: compactObject({
        lookbackDays: numberOrUndefined(run.lookbackDays),
        found: numberOrUndefined(run.found),
        stored: numberOrUndefined(run.stored)
      })
    });
  });
  const processes = (Array.isArray(status.processes) ? status.processes : []).map((process) => operationRun({
    source: SOURCE.FINANCING_RADAR,
    nativeId: `worker-${text(process.pid) || "unknown"}`,
    kind: "worker_process",
    type: "financing-radar-worker",
    title: "中文融资雷达 Worker",
    state: "running",
    outcome: "",
    blocking: false,
    message: "融资雷达后台进程正在运行",
    startedAt: "",
    updatedAt: "",
    finishedAt: "",
    progress: {},
    events: [],
    actions: buildOperationRunActions({ sourceView: "radar" }),
    metrics: compactObject({
      pid: numberOrUndefined(process.pid),
      command: text(process.command)
    })
  }));
  return [...processes, ...runs];
}

function adaptRelationRuns(tasks = []) {
  return (Array.isArray(tasks) ? tasks : []).map((task) => {
    const state = normalizeRelationState(task.status);
    const outcome = task.status === "dead_letter"
      ? "execution_failed"
      : state === "failed" ? "retry_scheduled" : state === "completed" ? "completed" : "";
    const message = relationMessage(task);
    return operationRun({
      source: SOURCE.CONTENT_RELATION,
      nativeId: text(task.id),
      kind: "projection_task",
      type: text(task.projectorKey) || "content-relation-projection",
      title: `${projectorLabel(task.projectorKey)} · ${text(task.ownerId) || "未知对象"}`,
      state,
      outcome,
      blocking: task.status === "dead_letter",
      message,
      startedAt: task.createdAt,
      updatedAt: task.updatedAt || task.createdAt,
      finishedAt: state === "completed" || task.status === "dead_letter" ? task.updatedAt : "",
      progress: {},
      events: [event({
        at: task.updatedAt || task.createdAt,
        stage: text(task.projectorKey),
        status: text(task.status),
        message
      })],
      actions: buildOperationRunActions({
        entryId: task.ownerType === "wiki_entry" ? task.ownerId : "",
        entryTitle: task.ownerType === "wiki_entry" ? task.ownerId : ""
      }),
      metrics: compactObject({
        attempts: numberOrUndefined(task.attempts),
        ownerType: text(task.ownerType),
        nextAttemptAt: task.nextAttemptAt || undefined
      })
    });
  });
}

function operationRun(value = {}) {
  return {
    id: `${value.source}:${value.nativeId}`,
    source: value.source,
    nativeId: value.nativeId,
    kind: value.kind,
    type: value.type,
    title: value.title,
    state: value.state,
    outcome: value.outcome || "",
    blocking: value.blocking === true,
    message: value.message || "",
    startedAt: iso(value.startedAt),
    updatedAt: iso(value.updatedAt),
    finishedAt: iso(value.finishedAt),
    progress: value.progress || {},
    events: (value.events || []).filter((item) => item.message || item.stage),
    actions: Array.isArray(value.actions) ? value.actions : [],
    metrics: value.metrics || {}
  };
}

function normalizeState(value) {
  const state = text(value).toLowerCase();
  if (["queued", "running", "completed", "failed", "cancelled"].includes(state)) return state;
  if (["succeeded", "success", "skipped"].includes(state)) return "completed";
  if (state === "pending") return "queued";
  return state || "queued";
}

function normalizeRelationState(value) {
  if (value === "pending") return "queued";
  if (value === "dead_letter") return "failed";
  return normalizeState(value);
}

function normalizeJobOutcome(job, state) {
  return deriveJobOutcome({
    ...job,
    status: state,
    type: job.type || job.jobType || job.job_type
  });
}

function jobMessage(job, { state, outcome, progress }) {
  if (outcome === "draft_blocked") return "草稿已保留，发布被质量门阻断";
  if (outcome === "publish_failed") return text(job.error) || "内容已生成，但发布动作失败";
  if (outcome === "published") return "已自动批准并发布";
  if (state === "failed") return text(job.error) || "任务执行失败";
  if (state === "cancelled") return "任务已取消";
  return progress.message || (state === "completed" ? "任务已完成" : state === "queued" ? "等待执行" : "正在运行");
}

function jobTitle(job = {}, radarCompanyByJobId = new Map()) {
  const payload = job.payload || {};
  const result = job.result || {};
  const progress = job.progress || job.lastProgress || {};
  const nativeId = text(job.jobId || job.id);
  const type = jobTypeLabel(job);
  const subject = text(
    payload.personName
    || payload.entryName
    || payload.companyName
    || payload.title
    || result.entryTitle
    || result.companyName
    || progress.entryTitle
    || progress.companyName
    || radarCompanyByJobId?.get?.(nativeId)
  );
  return subject ? `${type} · ${subject}` : type;
}

function jobTypeLabel(job = {}) {
  const value = text(job.type || job.jobId || job.id);
  if (/person[_-]?(ceo[_-]?)?enrichment/i.test(value)) return "补全人物信息";
  if (isRadarJob(job, value)) return "融资雷达入库";
  if (isLintJob(value)) return "质量检查";
  if (/prospectus/i.test(value)) return "招股书分析";
  if (/industry|report/i.test(value) || job.payload?.entryType === "行业") return "行业研究";
  if (/ingest/i.test(value)) return "知识入库";
  return text(job.type) || "后台任务";
}

function jobDomainView(job = {}) {
  const value = text(job.type || job.jobId || job.id);
  if (isRadarJob(job, value)) return "radar";
  if (isLintJob(value)) return "admin";
  return "";
}

function isRadarJob(job = {}, value = "") {
  return /financing[_-]radar/i.test(value) || job.payload?.channel === "融资雷达";
}

function isLintJob(value = "") {
  return /wiki[_-]?lint|lint/i.test(value);
}

function normalizeProgress(value = {}) {
  if (!value || typeof value !== "object") return {};
  return compactObject({
    stage: text(value.stage),
    stageIndex: numberOrUndefined(value.stageIndex),
    message: text(value.message),
    status: text(value.status),
    updatedAt: iso(value.updatedAt)
  });
}

function normalizeProgressEvents(values, fallback = {}) {
  const items = Array.isArray(values) ? values : [];
  const normalized = items.map((item) => event({
    at: item.updatedAt || item.at,
    stage: item.stage,
    status: item.status,
    message: item.message
  }));
  if (!normalized.length && (fallback.message || fallback.stage)) {
    normalized.push(event({
      at: fallback.updatedAt,
      stage: fallback.stage,
      status: fallback.status,
      message: fallback.message
    }));
  }
  return normalized;
}

function lintState(value) {
  return text(value).toLowerCase() === "failed" ? "failed" : "completed";
}

function lintMessage(summary = {}, run = {}) {
  if (text(run.status).toLowerCase() === "failed") return text(run.reason) || "质量检查执行失败";
  return `健康分 ${Number(summary.healthScore ?? 100)}，发现 ${Number(summary.findingsCreated || 0)} 项，自动修复 ${Number(summary.autoApplySucceeded || 0)} 项`;
}

function radarMessage(run = {}) {
  if (text(run.status).toLowerCase() === "failed") return text(run.error) || "融资雷达扫描失败";
  return `发现 ${Number(run.found || 0)} 条有效候选，当前保留 ${Number(run.stored || 0)} 条`;
}

function relationMessage(task = {}) {
  if (task.status === "dead_letter") return text(task.error) || "投影达到重试上限，已进入死信";
  if (task.status === "failed") return text(task.error) || "投影失败，等待自动重试";
  if (task.status === "running") return "正在生成内容关系投影";
  if (task.status === "pending") return "等待内容关系 worker 执行";
  return "内容关系投影已完成";
}

function projectorLabel(value) {
  return {
    authoritative_entry_v1: "权威关系投影",
    ai_relation_extraction_v1: "AI 关系抽取",
    industry_research_graph_v1: "行业研究图谱",
    us_company_funding_v1: "海外融资关系投影"
  }[value] || "内容关系投影";
}

function lintModeLabel(value) {
  return value === "review-first" ? "审核优先" : "自动闭环";
}

function radarReasonLabel(value) {
  return { schedule: "计划扫描", manual: "手动扫描", startup: "启动扫描" }[value] || text(value) || "扫描";
}

function buildRadarCompanyByJobId(status = {}) {
  const radar = status.financingRadar || status;
  const records = [
    ...(Array.isArray(radar.candidates) ? radar.candidates : []),
    ...(Array.isArray(radar.runs) ? radar.runs : [])
  ];
  const result = new Map();
  for (const record of records) {
    const companyName = text(record.companyName || record.entryTitle || record.title);
    if (!companyName) continue;
    [
      record.autoIngestJobId,
      record.ingestJobId,
      record.jobId,
      record.lastJobId,
      record.activeJobId
    ].map(text).filter(Boolean).forEach((jobId) => result.set(jobId, companyName));
  }
  return result;
}

function event({ at, stage, status, message }) {
  return { at: iso(at), stage: text(stage), status: text(status), message: text(message) };
}

function compactObject(value = {}) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== ""));
}

function numberOrUndefined(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function iso(value) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? text(value) : date.toISOString();
}

function text(value) {
  return String(value || "").trim();
}

module.exports = {
  SOURCE,
  adaptJobRun,
  adaptJobRuns,
  adaptLintRuns,
  adaptRadarRuns,
  adaptRelationRuns,
  buildRadarCompanyByJobId,
  compactObject,
  event,
  normalizeState,
  numberOrUndefined,
  operationRun,
  text
};
