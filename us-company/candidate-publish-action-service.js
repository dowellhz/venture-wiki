"use strict";

const { candidateRevision } = require("./candidate-aggregate.js");
const { buildPublishedCandidatePatch } = require("./candidate-workflow-service.js");
const {
  completeCandidatePublishAttempt,
  failCandidatePublishAttempt,
  startCandidatePublishAttempt
} = require("./candidate-publish-lifecycle.js");

function createCandidatePublishActionService({
  findGeneratedEntryForCandidate,
  persistCandidatePublishCheckpoint,
  publishCandidateNatively,
  updateExistingCompanyFromCandidate,
  clock = () => new Date().toISOString(),
  log = () => {}
} = {}) {
  async function publish(candidate = {}, { actor, now, config, signal, taskId } = {}) {
    signal?.throwIfAborted();
    const readNow = () => now || clock();
    const startedAt = readNow();
    const attemptedCandidate = await persistPublishStart(candidate, config, startedAt);
    if (!attemptedCandidate) return { skipped: true };
    try {
      const existingEntry = await findExistingEntry(attemptedCandidate);
      if (existingEntry?.id) {
        const action = await publishExisting(attemptedCandidate, existingEntry, {
          actor,
          startedAt,
          completedAt: readNow,
          config
        });
        return persistPublishOutcome(attemptedCandidate, action, "completed");
      }
      const action = await publishNew(attemptedCandidate, {
        actor,
        startedAt,
        completedAt: readNow,
        config, signal, taskId
      });
      return persistPublishOutcome(attemptedCandidate, action, "completed");
    } catch (error) {
      const failedAt = readNow();
      logPublishError(candidate, error);
      return persistPublishOutcome(attemptedCandidate, {
        patch: {
          ...failCandidatePublishAttempt(attemptedCandidate, error, config, failedAt),
          workflowRevision: candidateRevision(attemptedCandidate) + 1,
          updatedAt: failedAt,
          automationAppliedAt: failedAt
        }
      }, "failed");
    }
  }

  async function persistPublishStart(candidate, config, now) {
    const checkpointCandidate = {
      ...candidate,
      ...startCandidatePublishAttempt(candidate, config, now),
      workflowRevision: candidateRevision(candidate) + 1
    };
    try {
      const checkpoint = await persistCandidatePublishCheckpoint(checkpointCandidate, {
        expectedRevision: candidateRevision(candidate)
      });
      if (!checkpoint?.ok) throw new Error(checkpoint?.error || "US 公司发布 checkpoint 持久化失败");
      return checkpoint.candidate || checkpointCandidate;
    } catch (error) {
      log(`automation-publish-checkpoint-error id=${candidate.id || ""} name=${candidate.nameEn || candidate.companyName || ""} error=${error?.stack || error?.message || String(error)}`);
      return null;
    }
  }

  async function persistPublishOutcome(attemptedCandidate, action, phase) {
    const terminalCandidate = { ...attemptedCandidate, ...(action.patch || {}) };
    try {
      const checkpoint = await persistCandidatePublishCheckpoint(terminalCandidate, {
        expectedRevision: candidateRevision(attemptedCandidate)
      });
      if (!checkpoint?.ok) throw new Error(checkpoint?.error || `US 公司发布 ${phase} checkpoint 持久化失败`);
      return { ...action, patch: checkpoint.candidate || terminalCandidate };
    } catch (error) {
      log(`automation-publish-${phase}-checkpoint-error id=${attemptedCandidate.id || ""} name=${attemptedCandidate.nameEn || attemptedCandidate.companyName || ""} error=${error?.stack || error?.message || String(error)}`);
      return {
        ...action,
        patch: attemptedCandidate,
        checkpointPending: true
      };
    }
  }

  async function findExistingEntry(candidate) {
    log(`automation-publish-check id=${candidate.id || ""} name=${candidate.nameEn || candidate.companyName || ""}`);
    return findGeneratedEntryForCandidate(candidate);
  }

  async function publishExisting(candidate, existingEntry, { actor, startedAt, completedAt, config }) {
    log(`automation-publish-existing id=${candidate.id || ""} companyId=${existingEntry.id || ""}`);
    const existingUpdate = await updateExistingCompanyFromCandidate({
      ...candidate,
      linkedEntryId: existingEntry.id,
      linkedEntryTitle: existingEntry.title || candidate.nameEn || candidate.companyName || ""
    }, { actor, updatedAt: startedAt });
    if (!existingUpdate?.ok) throw new Error(existingUpdate?.error || "已有海外公司融资更新失败");
    const finishedAt = completedAt();
    return {
      patch: {
        ...buildPublishedCandidatePatch(existingEntry, candidate, {
          ingestCompletedAt: existingEntry.updatedAt || finishedAt,
          ...completeCandidatePublishAttempt(candidate, existingEntry.id, config, finishedAt),
          workflowRevision: candidateRevision(candidate) + 1,
          updatedAt: finishedAt
        }),
        automationAppliedAt: finishedAt
      },
      published: 1,
      reusedExisting: 1,
      updatedExisting: existingUpdate.updated ? 1 : 0
    };
  }

  async function publishNew(candidate, { actor, startedAt, completedAt, config, signal, taskId }) {
    log(`automation-publish-start id=${candidate.id || ""} name=${candidate.nameEn || candidate.companyName || ""}`);
    const native = await publishCandidateNatively(candidate, {
      actor, updatedAt: startedAt, signal, taskId,
      resumeFailedPublish: candidate.publishRecovery?.startedAt === startedAt
    });
    if (!native?.companyId) throw new Error(native?.error || "US 公司发布未返回 companyId");
    const finishedAt = completedAt();
    log(`automation-publish-finish id=${candidate.id || ""} companyId=${native.companyId || ""}`);
    return {
      patch: {
        ...buildPublishedCandidatePatch({
          id: native.companyId,
          title: candidate.nameEn || candidate.companyName || "",
          type: "US公司",
          usCompanyNative: true
        }, candidate, {
          ingestCompletedAt: finishedAt,
          ...completeCandidatePublishAttempt(candidate, native.companyId, config, finishedAt),
          workflowRevision: candidateRevision(candidate) + 1,
          updatedAt: finishedAt
        }),
        automationAppliedAt: finishedAt
      },
      published: 1,
      created: 1
    };
  }

  function logPublishError(candidate, error) {
    log(`automation-publish-error id=${candidate.id || ""} name=${candidate.nameEn || candidate.companyName || ""} error=${error?.stack || error?.message || String(error)}`);
  }

  return { publish };
}

module.exports = { createCandidatePublishActionService };
