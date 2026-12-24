"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  KNOWLEDGE_GAP_REPEAT_THRESHOLD,
  buildKnowledgeGapFromQaAudit
} = require("./knowledge-gap-model.js");
const {
  enqueueKnowledgeGapResearchJob
} = require("./knowledge-gap-research-job.js");

function createKnowledgeGapService({
  repository = null,
  appendAuditEvent = async () => {},
  enqueuePersistedJob = null,
  id,
  now,
  repeatThreshold = KNOWLEDGE_GAP_REPEAT_THRESHOLD
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function recordFromQaAudit(detail = {}) {
    const candidate = buildKnowledgeGapFromQaAudit(detail, { id, now });
    if (!candidate) return Result.ok({ status: "skipped", reason: "answer_sufficient" });
    if (!repository?.upsertKnowledgeGapWorkItem) {
      await audit.record("qa.knowledge_gap.persistence_unavailable", {
        actor: "QA知识缺口",
        fingerprint: candidate.fingerprint,
        entryId: candidate.entryId,
        triggerReason: candidate.triggerReason,
        contentRetained: true
      });
      return Result.fail("Knowledge gap repository unavailable", {
        status: "persistence_unavailable",
        workItem: candidate,
        contentRetained: true
      });
    }

    const saved = await repository.upsertKnowledgeGapWorkItem({
      ...candidate,
      repeatThreshold
    });
    if (saved?.ok === false) return saved;
    const workItem = saved?.workItem || candidate;
    await audit.record("qa.knowledge_gap.recorded", {
      actor: "QA知识缺口",
      workItemId: workItem.id,
      fingerprint: workItem.fingerprint,
      entryId: workItem.entryId,
      status: workItem.status,
      nextAction: workItem.nextAction,
      occurrences: workItem.occurrences,
      escalationLevel: workItem.escalationLevel,
      triggerReason: workItem.triggerReason
    });
    const researchJob = await scheduleResearch(workItem);
    return Result.ok({ status: "recorded", workItem, researchJob });
  }

  async function scheduleResearch(workItem) {
    if (!workItem.entryId || workItem.nextAction !== "research_evidence") {
      return { ok: true, status: "skipped", reason: "research_not_actionable" };
    }
    if (!repository?.claimKnowledgeGapResearch) {
      return { ok: true, status: "skipped", reason: "claim_unavailable" };
    }
    const claimed = await repository.claimKnowledgeGapResearch({
      id: workItem.id,
      claimedAt: typeof now === "function" ? now() : new Date().toISOString()
    });
    const claimedWorkItem = claimed?.workItem;
    if (claimed?.ok === false || !claimedWorkItem) {
      return claimed?.ok === false ? claimed : { ok: true, status: "skipped", reason: "already_claimed" };
    }
    const queued = await enqueueKnowledgeGapResearchJob({
      workItem: claimedWorkItem,
      enqueuePersistedJob
    });
    if (queued.ok) {
      await audit.record("qa.knowledge_gap.research_queued", {
        actor: "QA知识缺口",
        workItemId: claimedWorkItem.id,
        entryId: claimedWorkItem.entryId,
        jobId: queued.job?.jobId || "",
        automaticAttempt: claimedWorkItem.automaticAttempts
      });
      return queued;
    }
    await repository.releaseKnowledgeGapResearch?.({
      id: claimedWorkItem.id,
      releasedAt: typeof now === "function" ? now() : new Date().toISOString(),
      reason: queued.error || "queue_failed"
    });
    await audit.record("qa.knowledge_gap.research_queue_failed", {
      actor: "QA知识缺口",
      workItemId: claimedWorkItem.id,
      entryId: claimedWorkItem.entryId,
      reason: queued.error || "queue_failed",
      contentRetained: true
    });
    return queued;
  }

  return { recordFromQaAudit };
}

module.exports = {
  createKnowledgeGapService
};
