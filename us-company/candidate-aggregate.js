"use strict";

const { Result } = require("../shared/result.js");
const { isHighConfidenceChinaCompany } = require("./china-company-classification.js");
const { buildAutoArchiveReason, shouldArchiveExpiredEvidenceCandidate } = require("./candidate-workflow-service.js");
const { linkCandidateToExistingCompany } = require("./candidate-workflow-state-service.js");
const {
  findCandidateEntityIdentityConflict,
  resetCandidateEntityIdentity
} = require("./candidate-entity-identity-service.js");

const CANDIDATE_COMMAND = Object.freeze({
  ARCHIVE_EXPIRED_EVIDENCE: "archive_expired_evidence",
  ARCHIVE_LOW_CONFIDENCE: "archive_low_confidence",
  CONFIRM_CHINA_ARCHIVE: "confirm_china_archive",
  FAIL_PUBLISH: "fail_publish",
  LINK_EXISTING: "link_existing",
  PUBLISH: "publish",
  RESET_ENTITY_IDENTITY: "reset_entity_identity",
  RESTORE_CHINA_ARCHIVE: "restore_china_archive",
  START_PUBLISH: "start_publish"
});

function applyUsCompanyCandidateCommand(candidate = {}, command = {}, options = {}) {
  const type = String(command.type || "").trim();
  const now = options.now || new Date().toISOString();
  const currentRevision = candidateRevision(candidate);
  const outcome = transition(candidate, { ...command, type }, now);
  if (!outcome.ok) return outcome;
  return Result.ok({
    candidate: appendWorkflowEvent({
      ...outcome.candidate,
      workflowRevision: currentRevision + 1,
      updatedAt: now
    }, { type, at: now, actor: command.actor || "US radar", revision: currentRevision + 1 }),
    command: type,
    previousRevision: currentRevision,
    revision: currentRevision + 1
  });
}

function transition(candidate, command, now) {
  switch (command.type) {
    case CANDIDATE_COMMAND.ARCHIVE_EXPIRED_EVIDENCE:
      if (!shouldArchiveExpiredEvidenceCandidate(candidate, command.config || {}, Date.parse(now))) {
        return Result.fail("候选当前不符合过期归档条件", { code: "US_CANDIDATE_EVIDENCE_ARCHIVE_NOT_DUE" });
      }
      return archiveExpiredEvidence(candidate, now);
    case CANDIDATE_COMMAND.ARCHIVE_LOW_CONFIDENCE:
      if (isCompleted(candidate)) return invalid("已完成候选不能归档");
      return changed(candidate, {
        status: "archived_low_confidence",
        archiveReason: command.reason || candidate.archiveReason || "低置信候选归档",
        archivedAt: now
      });
    case CANDIDATE_COMMAND.RESTORE_CHINA_ARCHIVE:
      if (candidate.status !== "archived_china_company") return invalid("该候选不是中国公司自动归档记录");
      return changed(candidate, {
        status: "enriched",
        chinaCompanyReviewStatus: "false_positive",
        chinaCompanyReviewedAt: now,
        chinaCompanyReviewedBy: command.actor || "当前用户",
        archiveReason: "",
        archivedAt: ""
      });
    case CANDIDATE_COMMAND.CONFIRM_CHINA_ARCHIVE:
      if (candidate.status !== "archived_china_company") return invalid("该候选不是中国公司自动归档记录");
      return changed(candidate, {
        chinaCompanyReviewStatus: "confirmed",
        chinaCompanyReviewedAt: now,
        chinaCompanyReviewedBy: command.actor || "当前用户"
      });
    case CANDIDATE_COMMAND.LINK_EXISTING:
      if (isCompleted(candidate)) return invalid("候选已完成，不能重复链接");
      if (!String(command.entryId || "").trim()) return invalid("该候选没有可链接的已有公司");
      return validateEntityIdentity(linkCandidateToExistingCompany(candidate, {
        entryId: command.entryId,
        entryTitle: command.entryTitle,
        score: command.score,
        matchedSourceUrls: command.matchedSourceUrls
      }, { now, matchBasis: command.matchBasis }));
    case CANDIDATE_COMMAND.RESET_ENTITY_IDENTITY:
      if (candidate.status !== "entity_review_required" && candidate.entityReviewStatus !== "required") {
        return invalid("该候选当前不需要实体核验");
      }
      return changed(candidate, resetCandidateEntityIdentity(candidate, {
        now,
        actor: command.actor
      }));
    case CANDIDATE_COMMAND.START_PUBLISH:
      if (isCompleted(candidate)) return invalid("候选已完成，不能重复发布");
      return changed(candidate, { ingestStatus: "running", ingestStartedAt: now, ingestError: "" });
    case CANDIDATE_COMMAND.FAIL_PUBLISH:
      if (isCompleted(candidate)) return invalid("已完成候选不能回退为失败");
      return changed(candidate, { ingestStatus: "failed", ingestError: String(command.error || "发布失败") });
    case CANDIDATE_COMMAND.PUBLISH:
      if (!String(command.companyId || "").trim()) return invalid("发布后的 US 公司 id 缺失");
      return validateEntityIdentity({
        ...candidate,
        status: "published_new",
        ingestStatus: "completed",
        ingestCompletedAt: now,
        ingestError: "",
        publishedEntryId: "",
        publishedUsCompanyId: command.companyId,
        publishedEntryTitle: command.companyTitle || candidate.nameEn || candidate.companyName || ""
      });
    default:
      return invalid(`不支持的 US 候选命令：${command.type || "empty"}`);
  }
}

function archiveExpiredEvidence(candidate, now) {
  const chinaCompany = isHighConfidenceChinaCompany(candidate);
  return changed(candidate, {
    status: chinaCompany ? "archived_china_company" : "archived_evidence_expired",
    archiveReason: chinaCompany ? buildAutoArchiveReason(candidate) : "候选超出发现时效且补证预算已用尽，保留现有来源与核验记录。",
    archivedAt: now,
    automationAppliedAt: now
  });
}

function appendWorkflowEvent(candidate, event) {
  return {
    ...candidate,
    workflowEvents: [...(Array.isArray(candidate.workflowEvents) ? candidate.workflowEvents : []), event].slice(-50)
  };
}

function candidateRevision(candidate = {}) {
  const value = Number(candidate.workflowRevision || 0);
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

function isCompleted(candidate = {}) {
  return Boolean(candidate.publishedUsCompanyId || candidate.publishedEntryId)
    || candidate.status === "published_new"
    || candidate.status === "linked_existing"
    || candidate.matchStatus === "linked_existing";
}

function changed(candidate, patch) {
  return Result.ok({ candidate: { ...candidate, ...patch } });
}

function validateEntityIdentity(candidate) {
  const conflict = findCandidateEntityIdentityConflict(candidate);
  if (!conflict) return Result.ok({ candidate });
  return Result.fail(conflict.message, {
    code: "US_CANDIDATE_ENTITY_ID_CONFLICT",
    conflict
  });
}

function invalid(message) {
  return Result.fail(message, { code: "US_CANDIDATE_TRANSITION_REJECTED" });
}

module.exports = {
  CANDIDATE_COMMAND,
  applyUsCompanyCandidateCommand,
  candidateRevision,
  isCompleted
};
