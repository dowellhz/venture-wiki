"use strict";

const { isDeepStrictEqual } = require("node:util");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  buildAutoArchiveReason,
  canAutoLinkCandidate,
  canAutoPublishCandidate,
  canAutoUpdateExistingCompanyCandidate,
  isCandidateEntityAutomationBlocked,
  shouldAutoArchiveRejectedCandidate
} = require("./candidate-workflow-service.js");
const { DEFAULT_CONFIG } = require("./radar-config-service.js");
const { applyUsCompanyCandidateCommand, CANDIDATE_COMMAND } = require("./candidate-aggregate.js");
const { isHighConfidenceChinaCompany } = require("./china-company-classification.js");
const {
  deferCandidateForEvidence,
  finalizeEvidenceRetryBudget,
  shouldDeferExhaustedCandidate
} = require("./candidate-enrichment-lifecycle.js");
const {
  refreshUsCompanyCandidateDecision
} = require("./decision-service.js");
const {
  recoverLegacyOverseasCandidate,
  recoverRadarCandidates
} = require("./radar-candidate-recovery-service.js");
const { reconcileCandidateWorkflowState } = require("./candidate-workflow-state-service.js");
const { createCandidatePublishActionService } = require("./candidate-publish-action-service.js");

function createUsCompanyRadarAutomationService({
  appendAuditEvent = async () => {},
  archiveExpiredEvidenceInline = true,
  canPublishNatively = () => false,
  findGeneratedEntryForCandidate = async () => null,
  publishCandidateNatively = async () => ({ ok: false }),
  persistCandidatePublishCheckpoint = async (candidate) => ({ ok: true, candidate }),
  updateExistingCompanyFromCandidate = async () => ({ ok: false, error: "existing company funding updater unavailable" }),
  log = () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const publishActionService = createCandidatePublishActionService({
    findGeneratedEntryForCandidate,
    persistCandidatePublishCheckpoint,
    publishCandidateNatively,
    updateExistingCompanyFromCandidate,
    log
  });

  async function applyAutomation(candidates = [], config = {}, actor = "US radar", execution = {}) {
    execution.signal?.throwIfAborted();
    const now = new Date().toISOString();
    const identityReconciledCandidates = candidates.map(reconcileCandidateWorkflowState);
    const identityReconciled = !isDeepStrictEqual(identityReconciledCandidates, candidates);
    const recovery = recoverRadarCandidates(identityReconciledCandidates, config, now);
    const recoveredCandidates = recovery.candidates;
    const { insufficientEvidenceRecoveredIds, legacyOverseasRecoveredIds, recoveredIds } = recovery;
    const refreshedCandidates = recoveredCandidates.map((candidate) => refreshUsCompanyCandidateDecision(candidate, config));
    const refreshedIds = refreshedCandidates
      .filter((candidate, index) => candidate !== recoveredCandidates[index])
      .map((candidate) => candidate.id);
    const chinaCompanyArchivedIds = [];
    const actions = await runCandidateActions(refreshedCandidates, {
      actor,
      execution,
      now,
      autoLinkEnabled: config.autoLinkEnabled === "1",
      autoPublishEnabled: config.autoPublishEnabled === "1" && canPublishNatively(),
      linkThreshold: Number(config.autoLinkMinConfidence || DEFAULT_CONFIG.autoLinkMinConfidence),
      publishCandidate: publishActionService.publish,
      updateExistingCompanyFromCandidate,
      log,
      config
    });
    const { updates, linked, published, created, reusedExisting, updatedExisting } = actions;
    const automatedCandidates = refreshedCandidates.map((candidate) => updates.has(candidate.id) ? { ...candidate, ...updates.get(candidate.id) } : candidate);
    const finalization = finalizeCandidateStates(automatedCandidates, config, now, { archiveExpiredEvidenceInline, actor });
    const finalCandidates = finalization.candidates;
    const { archived, deferred } = finalization;
    chinaCompanyArchivedIds.push(...finalization.chinaCompanyArchivedIds);
    const entityReviewRequired = finalCandidates.filter(isCandidateEntityAutomationBlocked).length;
    if (!identityReconciled && !updates.size && !archived && !deferred && !recoveredIds.length && !refreshedIds.length) {
      return { candidates, linked, published, created, reusedExisting, updatedExisting, archived, deferred, recovered: 0, changed: false };
    }
    await audit.record("us_company.radar.automation", {
      actor,
      linked,
      published,
      created,
      reusedExisting,
      updatedExisting,
      archived,
      deferred,
      recovered: recoveredIds.length,
      decisionRefreshed: refreshedIds.length,
      chinaCompanyArchived: chinaCompanyArchivedIds.length,
      entityReviewRequired
    });
    if (legacyOverseasRecoveredIds.length) {
      await audit.record("us_company.radar.legacy_target_recovered", {
        actor,
        count: legacyOverseasRecoveredIds.length,
        candidateIds: legacyOverseasRecoveredIds
      });
    }
    if (chinaCompanyArchivedIds.length) {
      await audit.record("us_company.radar.china_company_archived", {
        actor,
        count: chinaCompanyArchivedIds.length,
        candidateIds: chinaCompanyArchivedIds
      });
    }
    if (insufficientEvidenceRecoveredIds.length) {
      await audit.record("us_company.radar.insufficient_evidence_recovered", {
        actor,
        count: insufficientEvidenceRecoveredIds.length,
        candidateIds: insufficientEvidenceRecoveredIds
      });
    }
    return {
      linked,
      published,
      created,
      reusedExisting,
      updatedExisting,
      archived,
      deferred,
      recovered: recoveredIds.length,
      decisionRefreshed: refreshedIds.length,
      changed: true,
      entityReviewRequired,
      candidates: finalCandidates
    };
  }

  return { applyAutomation };
}

async function runCandidateActions(candidates = [], options = {}) {
  const {
    actor, now, autoLinkEnabled, autoPublishEnabled, linkThreshold, config,
    publishCandidate, updateExistingCompanyFromCandidate, execution = {}
  } = options;
  const updates = new Map();
  let linked = 0;
  let published = 0;
  let created = 0;
  let reusedExisting = 0;
  let updatedExisting = 0;
  let publishAttempts = 0;
  const maxPublishAttempts = Math.max(1, Math.min(5, Number(config?.maxEnrichments || 3)));
  for (const candidate of candidates) {
    execution.signal?.throwIfAborted();
    if (!candidate?.id) continue;
    if (autoPublishEnabled && canAutoUpdateExistingCompanyCandidate(candidate, linkThreshold)) {
      try {
        const existingUpdate = await updateExistingCompanyFromCandidate(candidate, { ...execution, actor, updatedAt: now });
        if (!existingUpdate?.ok) throw new Error(existingUpdate?.error || "已有海外公司融资更新失败");
        updates.set(candidate.id, {
          status: "linked_existing",
          matchStatus: "linked_existing",
          linkedAt: now,
          updatedAt: now,
          automationAppliedAt: now,
          existingCompanyUpdateStatus: "completed",
          existingCompanyUpdateError: "",
          existingCompanyUpdatedAt: existingUpdate.updated ? now : candidate.existingCompanyUpdatedAt || ""
        });
        linked += 1;
        reusedExisting += 1;
        if (existingUpdate.updated) updatedExisting += 1;
      } catch (error) {
        updates.set(candidate.id, {
          existingCompanyUpdateStatus: "failed",
          existingCompanyUpdateError: error?.message || String(error),
          updatedAt: now,
          automationAppliedAt: now
        });
      }
      continue;
    }
    if (autoLinkEnabled && canAutoLinkCandidate(candidate, linkThreshold)) {
      updates.set(candidate.id, {
        status: "linked_existing",
        matchStatus: "linked_existing",
        linkedAt: now,
        updatedAt: now,
        automationAppliedAt: now
      });
      linked += 1;
      continue;
    }
    if (!autoPublishEnabled || !canAutoPublishCandidate(candidate, config, Date.parse(now))) continue;
    if (publishAttempts >= maxPublishAttempts) continue;
    publishAttempts += 1;
    const action = await publishCandidate(candidate, { actor, config, ...execution });
    if (!action?.patch) continue;
    updates.set(candidate.id, action.patch);
    if (action.patch.publishServiceWait && action.patch.ingestStatus === "failed") break;
    published += action.published || 0;
    created += action.created || 0;
    reusedExisting += action.reusedExisting || 0;
    updatedExisting += action.updatedExisting || 0;
  }
  return { updates, linked, published, created, reusedExisting, updatedExisting };
}

function finalizeCandidateStates(candidates, config, now, { archiveExpiredEvidenceInline, actor }) {
  const chinaCompanyArchivedIds = [];
  let archived = 0;
  let deferred = 0;
  const archivedCandidates = candidates.map((candidate) => {
    const rejected = shouldAutoArchiveRejectedCandidate(candidate);
    if (!rejected) {
      if (!archiveExpiredEvidenceInline) return candidate;
      const outcome = applyUsCompanyCandidateCommand(candidate, {
        type: CANDIDATE_COMMAND.ARCHIVE_EXPIRED_EVIDENCE, config, actor
      }, { now });
      if (!outcome.ok) return candidate;
      archived += 1;
      return outcome.candidate;
    }
    archived += 1;
    const chinaCompany = isHighConfidenceChinaCompany(candidate);
    if (chinaCompany) chinaCompanyArchivedIds.push(candidate.id);
    return {
      ...candidate,
      status: chinaCompany ? "archived_china_company" : "archived_low_confidence",
      archiveReason: buildAutoArchiveReason(candidate),
      archivedAt: now,
      updatedAt: now,
      automationAppliedAt: now
    };
  });
  const finalCandidates = archivedCandidates.map((candidate) => {
    const budgetedCandidate = finalizeEvidenceRetryBudget(candidate, config, now);
    if (!shouldDeferExhaustedCandidate(budgetedCandidate, config, Date.parse(now))) return budgetedCandidate;
    deferred += 1;
    return deferCandidateForEvidence(budgetedCandidate, {
      now,
      maxAttempts: config.maxEnrichmentAttempts
    });
  });
  return { candidates: finalCandidates, archived, deferred, chinaCompanyArchivedIds };
}

module.exports = {
  createUsCompanyRadarAutomationService,
  recoverLegacyOverseasCandidate
};
