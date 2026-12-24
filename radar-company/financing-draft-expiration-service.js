"use strict";

const { Result, resultToError } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { EXPIRED_DRAFT_WORK_PURPOSE } = require("../shared/radar-candidate-work-policy.js");
const { RADAR_WORKFLOW_EVENTS, radarCandidateWorkflowPatch } = require("../shared/radar-candidate-workflow-state-machine.js");
const {
  DRAFT_STATES,
  DRAFT_REVIEW_RETENTION_EXPIRED_REASON,
  FINANCING_PUBLICATION_EXPIRED_REASON,
  evaluateDraftPublicationFreshness
} = require("../entry/public.js");

const EXPIRED_DRAFT = "expired-retained-draft";
const EXPIRATION_REASONS = Object.freeze([DRAFT_REVIEW_RETENTION_EXPIRED_REASON, FINANCING_PUBLICATION_EXPIRED_REASON]);
const CANDIDATE_BATCH_LIMIT = 25;

function createFinancingDraftExpirationService({
  readFinancingRadarDrafts = async () => [],
  archiveDraftRecord,
  listExpiredDraftRadarCandidates,
  readDraftById,
  workCoordinator,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString(),
  log = () => {},
  isStopping = () => false
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function archiveExpiredDrafts(config = {}) {
    if (typeof archiveDraftRecord !== "function") return Result.fail("融资雷达草稿归档写入能力不可用", {
      code: "FINANCING_DRAFT_ARCHIVE_STORE_UNAVAILABLE",
      retryable: true
    });
    const drafts = await readFinancingRadarDrafts(boundedLimit(config.draftExpirationMaxPerRun));
    const summary = { scanned: drafts.length, archived: 0, retained: 0, failed: 0 };
    for (const draft of drafts) {
      const freshness = evaluateDraftPublicationFreshness(draft, {
        financingRadarPublicationMaxAgeDays: config.draftPublicationMaxAgeDays,
        now
      });
      if (!freshness.expired) {
        summary.retained += 1;
        continue;
      }
      const result = await archiveExpiredDraft(draft, freshness);
      if (result.ok && result.skipped) summary.retained += 1;
      else if (result.ok) summary.archived += 1;
      else summary.failed += 1;
    }
    if (summary.archived || summary.failed) {
      log(`financing draft expiration scanned=${summary.scanned} archived=${summary.archived} failed=${summary.failed}`);
    }
    const reconciled = await reconcileExpiredDraftCandidates(config);
    return Result.ok(reconciled ? { ...summary, candidatesArchived: reconciled } : summary);
  }

  async function reconcileExpiredDraftCandidates(config) {
    if (isStopping() || !workCoordinator?.isDurable() || !listExpiredDraftRadarCandidates || !readDraftById) return 0;
    const candidates = await listExpiredDraftRadarCandidates(EXPIRATION_REASONS, CANDIDATE_BATCH_LIMIT);
    let archived = 0;
    for (const candidate of candidates) {
      if (isStopping()) break;
      const owned = await workCoordinator.claimCandidate(candidate, EXPIRED_DRAFT_WORK_PURPOSE, {
        leaseDurationMs: config.autoIngestCandidateWorkLeaseMs
      });
      if (!owned.ok) throw resultToError(owned);
      if (!owned.claimed) continue;
      const current = owned.claim.candidate;
      const draft = await readDraftById(current.autoIngestDraftId);
      const candidatePatch = expiredDraftCandidatePatch(current, draft, normalizeNow(now));
      const saved = await workCoordinator.releaseCandidate(owned.claim, {
        outcome: candidatePatch ? EXPIRED_DRAFT : "draft_no_longer_expired",
        candidatePatch,
        ...(candidatePatch ? { checkpoint: { expiredDraft: { draftId: draft.id, reason: draft.archiveReason } } } : {})
      });
      if (!saved.ok) throw resultToError(saved);
      if (!candidatePatch) continue;
      archived += 1;
      await audit.record("financing.radar.expired_draft.reconciled", {
        candidateId: current.id, draftId: draft.id, reason: draft.archiveReason
      });
    }
    return archived;
  }

  async function archiveExpiredDraft(draft, freshness) {
    const timestamp = normalizeNow(now);
    const write = await archiveDraftRecord({
      draftId: draft.id,
      expectedDraftRevision: draft.draftRevision,
      archivedAt: timestamp,
      archiveReason: FINANCING_PUBLICATION_EXPIRED_REASON,
      patch: {
        publicationDisposition: "expired",
        publicationFreshness: {
          policy: FINANCING_PUBLICATION_EXPIRED_REASON,
          referenceAt: freshness.referenceAt,
          expiresAt: freshness.expiresAt,
          maxAgeDays: freshness.maxAgeDays,
          evaluatedAt: timestamp,
          reason: freshness.reason
        }
      }
    });
    if (write?.ok === false) return Result.fail(write.error || "融资雷达过期草稿归档失败", {
      code: write.code || "FINANCING_DRAFT_ARCHIVE_WRITE_FAILED",
      retryable: write.retryable !== false
    });
    if (write?.skipped) return Result.ok({ skipped: true });
    await audit.record("draft.publication.expired", {
      actor: "融资雷达时效治理",
      draftId: draft.id,
      title: draft.title || "",
      qualityProfile: draft.qualityProfile || "",
      referenceAt: freshness.referenceAt,
      expiresAt: freshness.expiresAt,
      maxAgeDays: freshness.maxAgeDays,
      reason: freshness.reason
    });
    return Result.ok({ draft: write?.draft });
  }

  return { archiveExpiredDrafts };
}

function expiredDraftCandidatePatch(candidate, draft, at) {
  if (draft?.type !== "公司" || (draft.lifecycleStatus || draft.status) !== DRAFT_STATES.ARCHIVED
    || !EXPIRATION_REASONS.includes(draft.archiveReason)) return null;
  return {
    status: "已归档", archivedAt: at, archiveReason: EXPIRED_DRAFT,
    autoIngestStatus: "suppressed", autoIngestDisposition: EXPIRED_DRAFT, autoIngestNextRetryAt: "",
    autoIngestError: "关联草稿已因时效规则归档，候选已退出待处理队列。",
    ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.ARCHIVED, { updatedAt: at })
  };
}

function boundedLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 200;
  return Math.max(1, Math.min(500, Math.floor(parsed)));
}

function normalizeNow(now) {
  const value = typeof now === "function" ? now() : now;
  const parsed = value instanceof Date ? value : new Date(value || Date.now());
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString();
}

module.exports = {
  createFinancingDraftExpirationService, EXPIRED_DRAFT, expiredDraftCandidatePatch
};
