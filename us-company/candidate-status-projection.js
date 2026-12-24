"use strict";

const { isCandidatePublishRetryBudgetExhausted } = require("./candidate-publish-lifecycle.js");

const PRESENTATION = Object.freeze({
  archived: ["已归档", "idle", "none", "候选已归档"],
  entity_review: ["实体待核验", "danger", "verify_entity", "核验实体与证据后继续"],
  published: ["已发布", "success", "open_company", "入库已完成"],
  linked: ["已链接", "success", "open_company", "已链接已有公司"],
  running: ["正在生成", "running", "observe", "正在生成公司条目"],
  queued: ["等待执行", "running", "observe", "等待持久化任务执行"],
  budget_exhausted: ["重试预算耗尽", "warning", "review_retry", "已停止自动消耗；检查保留草稿及原因后重试"],
  retry_wait: ["等待重试", "warning", "retry_when_due", "等待有预算的阶段续跑"],
  cancelled: ["已取消", "idle", "review_retry", "已停止执行，保留已有生成进度"],
  evidence_pending: ["等待证据", "warning", "supplement_evidence", "补充来源后重新评估"],
  ready: ["可生成", "success", "generate", "自动发布前置检查已通过"],
  discovered: ["等待整理", "idle", "enrich", "等待抓取和 AI 整理"]
});

function projectCandidateStatus(candidate = {}, config = {}) {
  const state = resolveState(candidate, config);
  const [label, tone, nextAction, message] = PRESENTATION[state];
  const blockingReason = candidate.entityReviewReason || candidate.ingestError || candidate.enrichmentError
    || candidate.evidencePendingReason || candidate.publishCheckpoint?.error || "";
  return { version: 1, mainState: state, label, tone, nextAction, message,
    prechecksPassed: candidate.status === "auto_publish_ready",
    autoExecutable: ["ready", "discovered"].includes(state),
    nextRetryAt: candidate.ingestNextRetryAt || candidate.evidenceNextRetryAt || "",
    blockingReason, retainedDraft: Boolean(candidate.publishCheckpoint?.retainedDraft),
    checkpointId: candidate.publishCheckpoint?.checkpointId || "" };
}

function resolveState(candidate, config) {
  if (String(candidate.status || "").startsWith("archived")) return "archived";
  if (candidate.status === "entity_review_required" || candidate.entityReviewStatus === "required") return "entity_review";
  if (candidate.status === "published_new" || candidate.publishedEntryId || candidate.publishedUsCompanyId) return "published";
  if (candidate.status === "linked_existing" || candidate.linkedEntryId) return "linked";
  if (candidate.ingestStatus === "running" || candidate.enrichmentStatus === "running") return "running";
  if (candidate.ingestStatus === "queued") return "queued";
  if (candidate.ingestStatus === "cancelled") return "cancelled";
  if (candidate.publishServiceWait?.exhausted || candidate.enrichmentServiceWait?.exhausted) return "budget_exhausted";
  if (candidate.ingestStatus === "failed" && candidate.publishServiceWait) return "retry_wait";
  if (candidate.ingestRetryExhaustedAt || candidate.publishCheckpoint?.status === "retry_exhausted"
    || (candidate.ingestStatus === "failed" && isCandidatePublishRetryBudgetExhausted(candidate, config))) return "budget_exhausted";
  if (candidate.ingestStatus === "failed" || candidate.enrichmentStatus === "failed" || candidate.status === "failed") return "retry_wait";
  if (candidate.status === "auto_publish_ready") return "ready";
  if (["evidence_pending", "low_confidence", "linked_existing_candidate"].includes(candidate.status)
    || (candidate.automationDecision || candidate.decision)?.action === "hold") return "evidence_pending";
  return "discovered";
}

function countCandidateMainStates(candidates) {
  return candidates.reduce((counts, candidate) => {
    const state = candidate.workflowProjection?.mainState || projectCandidateStatus(candidate).mainState;
    counts[state] = (counts[state] || 0) + 1;
    return counts;
  }, {});
}

function summarizeCandidateWorkflowGroups(groups, config = {}, now = Date.now()) {
  const counts = {};
  let oldest = Infinity;
  for (const group of groups) {
    const state = projectCandidateStatus(group.projection, config).mainState;
    counts[state] = (counts[state] || 0) + Number(group.count || 0);
    const timestamp = Date.parse(group.oldest_at);
    if (["queued", "retry_wait", "running"].includes(state) && Number.isFinite(timestamp)) oldest = Math.min(oldest, timestamp);
  }
  return { scope: "allRadarCandidates", total: Object.values(counts).reduce((sum, count) => sum + count, 0),
    counts, oldestPendingAgeMs: Number.isFinite(oldest) ? Math.max(0, now - oldest) : null };
}

module.exports = { projectCandidateStatus, countCandidateMainStates, summarizeCandidateWorkflowGroups };
