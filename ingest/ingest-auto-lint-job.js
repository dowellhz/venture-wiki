"use strict";

const { WIKI_LINT_JOB_TYPE } = require("../quality/wiki-lint-job-contract.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

async function enqueueIngestAutoLintJob({
  enqueuePersistedJob = null,
  appendAuditEvent = async () => {},
  lint = null,
  draft = {},
  approval = {},
  options = {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  if (typeof enqueuePersistedJob !== "function") return null;
  const prepared = lint?.jobId ? lint : prepareIngestAutoLintJob({ draft, approval, options });
  if (!prepared?.jobId || !prepared?.payload) return null;
  const result = await enqueuePersistedJob(prepared.jobId, {
    type: WIKI_LINT_JOB_TYPE,
    payload: prepared.payload
  });
  await audit.record("wiki.lint.async_queued", {
    actor: prepared.payload.actor,
    jobId: prepared.jobId,
    draftId: prepared.payload.draftId,
    entryId: prepared.payload.entryId,
    entryTitle: prepared.payload.entryTitle,
    duplicate: Boolean(result?.duplicate)
  }).catch(() => {});
  return {
    ok: Boolean(result?.ok),
    async: true,
    queued: Boolean(result?.queued || result?.accepted),
    duplicate: Boolean(result?.duplicate),
    jobId: prepared.jobId,
    status: result?.status || ""
  };
}

function prepareIngestAutoLintJob({ draft = {}, approval = {}, options = {} } = {}) {
  const actor = options.uploader || options.actor || options.reviewer || "自动入库清洗";
  const jobId = buildIngestAutoLintJobId({
    draftId: draft.id,
    entryId: approval.entryId,
    title: approval.entryTitle || draft.title
  });
  return {
    ok: true,
    async: true,
    pending: true,
    jobId,
    status: "pending",
    payload: {
      source: "ingest-auto-approval",
      actor,
      verifyActor: `${actor}复检`,
      autoApply: true,
      draftId: draft.id || "",
      entryId: approval.entryId || "",
      entryTitle: approval.entryTitle || draft.title || "",
      channel: options.channel || "",
      uploader: options.uploader || "",
      jobOrigin: options.jobOrigin || options.origin || ""
    }
  };
}

async function runWikiLintJob({ job = {}, wikiLintService = null, context = {} } = {}) {
  if (!wikiLintService?.runLint) throw new Error("wiki lint service is unavailable");
  const payload = job.payload || {};
  const entryId = String(payload.entryId || "").trim();
  if (!entryId) throw new Error("async wiki lint entryId is required");
  const actor = payload.actor || "异步入库清洗";
  const verifyActor = payload.verifyActor || `${actor}复检`;
  const autoApply = payload.autoApply !== false;
  const reason = payload.source || "ingest-auto-approval";
  const entryIds = [entryId];
  context.reportProgress?.({
    stage: "wiki-lint",
    stageIndex: 1,
    status: "running",
    message: "正在执行入库后的 Wiki 健康清洗。",
    detail: payload.entryTitle || payload.entryId || ""
  });
  const firstPass = await wikiLintService.runLint({
    actor,
    autoApply,
    reason,
    entryIds
  });
  context.reportProgress?.({
    stage: "wiki-lint",
    stageIndex: 2,
    status: "running",
    message: "正在复检 Wiki 健康清洗结果。",
    detail: summarizeLintPass(firstPass)
  });
  const verifyPass = shouldVerifyLintPass(firstPass)
    ? await wikiLintService.runLint({
        actor: verifyActor,
        autoApply,
        reason: `${reason}-verify`,
        entryIds
      })
    : { ok: true, skipped: true, reason: "no-changes-to-verify" };
  context.reportProgress?.({
    stage: "wiki-lint",
    stageIndex: 3,
    status: "success",
    message: "入库后的 Wiki 健康清洗已完成。",
    detail: summarizeLintPass(verifyPass)
  });
  return {
    ok: true,
    firstPass: summarizeLintResult(firstPass),
    verifyPass: summarizeLintResult(verifyPass),
    passes: [summarizeLintResult(firstPass), summarizeLintResult(verifyPass)]
  };
}

function shouldVerifyLintPass(result = {}) {
  const deterministic = Number(result?.summary?.autoApplySucceeded || result?.autoApplied?.length || 0);
  const remediation = Number(result?.summary?.remediation?.autoApplied || result?.remediation?.summary?.autoApplied || 0);
  return deterministic > 0 || remediation > 0;
}

function buildIngestAutoLintJobId({ draftId = "", entryId = "", title = "" } = {}) {
  const key = entryId || draftId || title || "unknown";
  return `job_wiki_lint_${safeJobIdPart(key)}`;
}

function summarizeLintPass(result = {}) {
  if (result?.skipped) return result.reason || "已跳过";
  const open = result?.health?.open ?? "";
  const autoApplied = result?.summary?.autoApplySucceeded ?? result?.autoApplied?.length ?? "";
  return `open=${open}; autoApplied=${autoApplied}`;
}

function summarizeLintResult(result = {}) {
  return {
    ok: Boolean(result?.ok),
    skipped: Boolean(result?.skipped),
    reason: result?.reason || "",
    health: result?.health ? {
      score: result.health.score,
      open: result.health.open
    } : null,
    summary: result?.summary ? {
      autoApplySucceeded: result.summary.autoApplySucceeded,
      autoApplyFailed: result.summary.autoApplyFailed,
      open: result.summary.open,
      resolved: result.summary.resolved
    } : null
  };
}

function safeJobIdPart(value = "") {
  return String(value || "unknown")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 100) || "unknown";
}

module.exports = {
  WIKI_LINT_JOB_TYPE,
  buildIngestAutoLintJobId,
  enqueueIngestAutoLintJob,
  prepareIngestAutoLintJob,
  runWikiLintJob,
  shouldVerifyLintPass
};
