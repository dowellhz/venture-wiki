"use strict";

const { RADAR_WORKFLOW_EVENTS, radarCandidateWorkflowPatch } = require("../shared/radar-candidate-workflow-state-machine.js");
const { Result } = require("../shared/result.js");
const { inferOrigin } = require("../workflow-runtime/public.js");
const { isCandidateAutoIngestSuppressed } = require("./auto-ingest-suppression.js");

function prepareFinancingPublicationLinks({ candidates = [], job = null, draftId, entry, publishedAt } = {}) {
  const payload = job?.payload || {};
  const task = payload.radarTask;
  const radarJob = Boolean(task) || payload.origin === "financing_radar" || inferOrigin(payload) === "financing_radar";
  if (radarJob && candidates.length !== 1) return conflict("雷达发布缺少唯一候选关联");
  const links = [];
  for (const candidate of candidates) {
    if (isCandidateAutoIngestSuppressed(candidate) || candidate.workflow?.outcome === "archived") {
      return conflict("候选已归档或被删除抑制，不能发布迟到结果");
    }
    if (job ? candidate.autoIngestJobId !== job.id : candidate.autoIngestDraftId !== draftId) {
      return conflict("发布关联已变化，不能覆盖候选当前任务或草稿");
    }
    if (task && (task.version !== 1 || task.attemptId !== job.id || task.candidateKey !== candidate.storageKey
      || !task.taskId || task.taskId !== candidate.autoIngestTaskId)) {
      return conflict("发布任务与候选业务身份不一致");
    }
    if ((candidate.workflow?.outcome === "published" || candidate.autoIngestStatus === "succeeded")
      && [candidate.entryId, candidate.autoIngestEntryId].some(id => id && id !== entry.id)) {
      return conflict("已发布候选不能被迟到结果关联到另一档案");
    }
    links.push({ candidateKey: candidate.storageKey, patch: {
      status: "已存在，已入库", entryId: entry.id, entryTitle: entry.title || candidate.companyName || "",
      autoIngestEntryId: entry.id, autoIngestStatus: "succeeded", autoIngestDraftId: "",
      autoIngestAt: publishedAt, autoIngestError: "", autoIngestNextRetryAt: "",
      autoIngestDisposition: "", autoIngestFailureCategory: "",
      ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.PUBLISHED, { updatedAt: publishedAt })
    } });
  }
  return Result.ok({ links });
}

function conflict(message) {
  return Result.fail(message, { code: "RADAR_PUBLICATION_BINDING_CHANGED", conflict: true });
}

module.exports = { prepareFinancingPublicationLinks };
