"use strict";

const { normalizeUsCompanyIdentityName } = require("../shared/company-name-normalizer.js");

const ENTITY_ID_FIELDS = Object.freeze([
  "linkedEntryId",
  "existingCompanyId",
  "publishedUsCompanyId"
]);

function collectCandidateEntityReferences(candidate = {}) {
  return ENTITY_ID_FIELDS.map((field) => ({
    field,
    id: String(candidate[field] || "").trim()
  })).filter((item) => item.id);
}

function candidateEntityTargetIds(candidate = {}) {
  return Array.from(new Set(collectCandidateEntityReferences(candidate).map((item) => item.id)));
}

function candidateEntityNameKeys(candidate = {}) {
  const names = [
    candidate.nameEn,
    candidate.companyName,
    candidate.title,
    candidate.name,
    candidate.englishName,
    ...(Array.isArray(candidate.companyAliases) ? candidate.companyAliases : []),
    ...(Array.isArray(candidate.aliases) ? candidate.aliases : []),
    ...(Array.isArray(candidate.englishAliases) ? candidate.englishAliases : [])
  ];
  const keys = new Set();
  for (const name of names) {
    const key = normalizeUsCompanyIdentityName(name);
    if (!key) continue;
    keys.add(key);
    const withoutAi = key.replace(/\s+ai$/i, "").trim();
    if (withoutAi) keys.add(withoutAi);
  }
  return Array.from(keys);
}

// canMergeCandidates requires a shared target or a compatible name.
function candidateMergeKeys(candidate) {
  return [
    ...candidateEntityTargetIds(candidate).map(id => "id:" + id),
    ...candidateEntityNameKeys(candidate).map(name => "name:" + name)
  ];
}

function haveCompatibleCandidateNames(left = {}, right = {}) {
  const leftKeys = new Set(candidateEntityNameKeys(left));
  const rightKeys = candidateEntityNameKeys(right);
  return leftKeys.size > 0 && rightKeys.some((key) => leftKeys.has(key));
}

function haveSameCandidateEntityTarget(left = {}, right = {}) {
  const leftIds = new Set(candidateEntityTargetIds(left));
  const rightIds = candidateEntityTargetIds(right);
  return leftIds.size > 0 && rightIds.some((id) => leftIds.has(id));
}

function haveDisjointCandidateEntityTargets(left = {}, right = {}) {
  const leftIds = candidateEntityTargetIds(left);
  const rightIds = candidateEntityTargetIds(right);
  if (!leftIds.length || !rightIds.length) return false;
  const rightSet = new Set(rightIds);
  return !leftIds.some((id) => rightSet.has(id));
}

function findCandidateEntityIdentityConflict(candidate = {}) {
  const references = collectCandidateEntityReferences(candidate);
  const ids = Array.from(new Set(references.map((item) => item.id)));
  if (ids.length > 1) {
    return {
      code: "conflicting_company_ids",
      message: "候选关联了多个不同的公司记录，必须先核验实体身份",
      ids,
      references
    };
  }
  const nameMismatch = findAssociatedNameMismatch(candidate);
  if (nameMismatch) {
    return {
      code: "company_name_association_mismatch",
      message: "候选公司名与已关联公司名不一致，必须先核验实体身份",
      ids,
      references,
      ...nameMismatch
    };
  }
  return null;
}

function hasCandidateEntityIdentityConflict(candidate = {}) {
  return Boolean(findCandidateEntityIdentityConflict(candidate));
}

function markCandidateEntityReviewRequired(candidate = {}, options = {}) {
  const conflict = options.conflict || findCandidateEntityIdentityConflict(candidate);
  if (!conflict) return candidate;
  const now = options.now || new Date().toISOString();
  const currentCheckpoint = candidate.entityReviewCheckpoint;
  const checkpoint = currentCheckpoint && currentCheckpoint.conflictCode === conflict.code
    ? currentCheckpoint
    : {
      createdAt: now,
      conflictCode: conflict.code,
      previousStatus: candidate.status || "discovered",
      candidateSnapshot: buildCandidateEntityReviewSnapshot(candidate),
      nextStep: "human_reset_associations_then_ai_revalidate"
    };
  return {
    ...candidate,
    status: "entity_review_required",
    entityReviewStatus: "required",
    entityReviewReason: conflict.message,
    entityIdentityConflict: conflict,
    entityReviewCheckpoint: checkpoint,
    automationBlocked: true,
    automationBlockedReason: conflict.code,
    entityReviewDetectedAt: candidate.entityReviewDetectedAt || now,
    updatedAt: candidate.updatedAt || now
  };
}

function buildCandidateEntityReviewSnapshot(candidate = {}) {
  return {
    candidateId: candidate.id || "",
    nameEn: candidate.nameEn || candidate.companyName || "",
    sourceUrl: candidate.sourceUrl || "",
    sourceUrls: Array.isArray(candidate.sourceUrls) ? candidate.sourceUrls.slice(0, 30) : [],
    sourceEvidence: Array.isArray(candidate.sourceEvidence) ? candidate.sourceEvidence.slice(0, 50) : [],
    fundingAmount: candidate.fundingAmount || candidate.amount || "",
    fundingRound: candidate.fundingRound || candidate.round || "",
    fundingDate: candidate.fundingDate || "",
    references: collectCandidateEntityReferences(candidate)
  };
}

function resetCandidateEntityIdentity(candidate = {}, options = {}) {
  const now = options.now || new Date().toISOString();
  const previousConflict = candidate.entityIdentityConflict || findCandidateEntityIdentityConflict(candidate);
  const resolvedConflicts = Array.isArray(candidate.resolvedEntityIdentityConflicts)
    ? candidate.resolvedEntityIdentityConflicts
    : [];
  const reviewCheckpoints = Array.isArray(candidate.entityReviewCheckpoints)
    ? candidate.entityReviewCheckpoints
    : [];
  const currentCheckpoint = candidate.entityReviewCheckpoint;
  return {
    ...candidate,
    linkedEntryId: "",
    linkedEntryTitle: "",
    existingCompanyId: "",
    existingCompanyTitle: "",
    publishedEntryId: "",
    publishedUsCompanyId: "",
    publishedEntryTitle: "",
    matchStatus: "",
    matchedSourceUrls: [],
    status: "enrichment_pending",
    failureCategory: "identity_mismatch",
    entityReviewStatus: "reset_for_retry",
    entityReviewReason: "",
    entityIdentityConflict: null,
    resolvedEntityIdentityConflicts: previousConflict ? [...resolvedConflicts, {
      ...previousConflict,
      resolvedAt: now,
      resolvedBy: options.actor || "当前用户",
      resolution: "reset_associations_for_ai_revalidation"
    }].slice(-10) : resolvedConflicts,
    entityReviewCheckpoints: [...reviewCheckpoints, currentCheckpoint ? {
      ...currentCheckpoint,
      resolvedAt: now,
      resolvedBy: options.actor || "当前用户"
    } : {
      createdAt: now,
      resolvedAt: now,
      resolvedBy: options.actor || "当前用户",
      conflict: previousConflict || null
    }].slice(-10),
    entityReviewCheckpoint: null,
    entityReviewedAt: now,
    entityReviewedBy: options.actor || "当前用户",
    automationBlocked: false,
    automationBlockedReason: "",
    enrichmentStatus: "pending",
    enrichmentError: "",
    enrichmentAttempts: 0,
    enrichmentNextRetryAt: "",
    evidenceNextRetryAt: "",
    ingestStatus: "",
    ingestError: "",
    ingestJobId: "",
    sourceCorrection: null,
    updatedAt: now
  };
}

function findAssociatedNameMismatch(candidate = {}) {
  const candidateNames = candidateEntityNameKeys(candidate);
  if (!candidateNames.length) return null;
  const candidateNameSet = new Set(candidateNames);
  const associations = [
    { idField: "linkedEntryId", titleField: "linkedEntryTitle" },
    { idField: "existingCompanyId", titleField: "existingCompanyTitle" },
    { idField: "publishedEntryId", titleField: "publishedEntryTitle" },
    { idField: "publishedUsCompanyId", titleField: "publishedEntryTitle" }
  ];
  for (const association of associations) {
    if (!String(candidate[association.idField] || "").trim()) continue;
    const title = String(candidate[association.titleField] || "").trim();
    if (!title) continue;
    const titleKeys = candidateEntityNameKeys({ nameEn: title });
    if (titleKeys.some((key) => candidateNameSet.has(key))) continue;
    return {
      candidateNames,
      association: {
        idField: association.idField,
        id: String(candidate[association.idField] || "").trim(),
        titleField: association.titleField,
        title,
        titleKeys
      }
    };
  }
  return null;
}

module.exports = {
  ENTITY_ID_FIELDS,
  candidateEntityNameKeys,
  candidateMergeKeys,
  candidateEntityTargetIds,
  collectCandidateEntityReferences,
  findCandidateEntityIdentityConflict,
  hasCandidateEntityIdentityConflict,
  haveCompatibleCandidateNames,
  haveDisjointCandidateEntityTargets,
  haveSameCandidateEntityTarget,
  markCandidateEntityReviewRequired,
  resetCandidateEntityIdentity
};
