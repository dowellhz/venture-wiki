"use strict";

const { Result } = require("../shared/result.js");
const {
  STRONG_EXTERNAL_IDENTIFIER_TYPES,
  createEntityResolutionDecision,
  normalizeAliasKey,
  normalizeExternalIdentifierKey
} = require("./entity-identity.js");
const {
  collectEntityExternalIdentifiers
} = require("./entity-external-identifier-service.js");

const DEFAULT_POLICY_VERSION = "entity-preflight-v1";
const AUTO_MATCH_CONFIDENCE = 0.9;

function createEntityPreflightResolutionService({
  findAliasCandidates,
  findIdentifierCandidates = null,
  recordResolutionDecision,
  assessCandidates = null,
  now = () => new Date().toISOString()
} = {}) {
  if (typeof findAliasCandidates !== "function") throw new Error("findAliasCandidates is required");
  if (findIdentifierCandidates !== null && typeof findIdentifierCandidates !== "function") {
    throw new Error("findIdentifierCandidates must be a function");
  }
  if (typeof recordResolutionDecision !== "function") throw new Error("recordResolutionDecision is required");
  if (assessCandidates !== null && typeof assessCandidates !== "function") {
    throw new Error("assessCandidates must be a function");
  }

  async function resolveBeforeCreate(request = {}) {
    let context;
    try {
      context = normalizeRequest(request);
    } catch (error) {
      return Result.fail(error);
    }

    const candidatesResult = await collectCandidates(
      context,
      findAliasCandidates,
      findIdentifierCandidates
    );
    if (!candidatesResult.ok) return candidatesResult;
    const candidates = candidatesResult.candidates;
    let assessment = candidates.length
      ? deterministicIdentifierAssessment(candidatesResult.identifierMatches)
        || { outcome: "manual_review", reason: "identity candidates require evidence-based resolution" }
      : { outcome: "create_new", reason: "no active identity alias candidate" };

    if (candidates.length && assessCandidates) {
      try {
        assessment = normalizeAssessment(await assessCandidates({ ...context, candidates }), candidates);
      } catch (error) {
        assessment = {
          outcome: "manual_review",
          reason: `identity assessment unavailable: ${error.message || String(error)}`,
          evidence: { assessmentUnavailable: true }
        };
      }
    }

    const decision = createEntityResolutionDecision({
      subjectType: context.subjectType,
      subjectId: context.subjectId,
      subjectRevision: context.subjectRevision,
      policyVersion: context.policyVersion,
      outcome: assessment.outcome,
      identityId: assessment.identityId || "",
      confidence: assessment.confidence ?? null,
      evidence: {
        queriedAliasKeys: context.aliasKeys,
        candidateIdentityIds: candidates.map((candidate) => candidate.identityId),
        queriedIdentifiers: context.identifiers,
        requestEvidence: context.evidence,
        ...(assessment.evidence || {})
      },
      reason: assessment.reason || "",
      decidedBy: assessment.decidedBy || "entity-preflight-resolver",
      decidedAt: now()
    });
    const recorded = await recordResolutionDecision(decision);
    if (recorded?.ok === false) {
      return Result.fail(recorded.error || "failed to persist identity resolution", {
        code: "IDENTITY_RESOLUTION_PERSIST_FAILED",
        decision
      });
    }
    return Result.ok({
      decision,
      candidates,
      allowCreate: decision.outcome === "create_new",
      matchedIdentityId: decision.outcome === "matched" ? decision.identityId : "",
      requiresManualReview: decision.outcome === "manual_review"
    });
  }

  return Object.freeze({ resolveBeforeCreate });
}

async function collectCandidates(context, findAliasCandidates, findIdentifierCandidates = null) {
  const byIdentity = new Map();
  const identifierMatches = [];
  try {
    for (const aliasKey of context.aliasKeys) {
      const value = await findAliasCandidates({
        entityType: context.entityType,
        aliasKey,
        limit: context.candidateLimit
      });
      const candidates = Array.isArray(value) ? value : value?.candidates;
      if (!Array.isArray(candidates)) {
        return Result.fail(value?.error || "identity candidate query failed", {
          code: "IDENTITY_CANDIDATE_QUERY_FAILED"
        });
      }
      for (const candidate of candidates) {
        if (candidate?.identityId) byIdentity.set(candidate.identityId, candidate);
      }
    }
    if (findIdentifierCandidates) {
      for (const identifier of context.identifiers) {
        const value = await findIdentifierCandidates({
          entityType: context.entityType,
          identifierType: identifier.type,
          identifierKey: identifier.key,
          scopeKey: identifier.scopeKey,
          limit: context.candidateLimit
        });
        const candidates = Array.isArray(value) ? value : value?.candidates;
        if (!Array.isArray(candidates)) {
          return Result.fail(value?.error || "identity identifier query failed", {
            code: "IDENTITY_IDENTIFIER_QUERY_FAILED"
          });
        }
        for (const candidate of candidates) {
          if (!candidate?.identityId) continue;
          byIdentity.set(candidate.identityId, candidate);
          identifierMatches.push({ identifier, candidate });
        }
      }
    }
    return Result.ok({ candidates: Array.from(byIdentity.values()), identifierMatches });
  } catch (error) {
    return Result.fail(error, { code: "IDENTITY_CANDIDATE_QUERY_FAILED" });
  }
}

function normalizeRequest(request) {
  const entityType = requiredString(request.entityType, "entityType");
  const scopeKey = requiredString(request.scopeKey, "scopeKey");
  const names = Array.from(new Set([
    request.name,
    ...(Array.isArray(request.aliases) ? request.aliases : [])
  ].map((value) => String(value || "").trim()).filter(Boolean)));
  if (!names.length) throw new Error("name is required");
  const aliasKeys = Array.from(new Set(names
    .map((name) => normalizeAliasKey(entityType, name, scopeKey))
    .filter(Boolean)));
  if (!aliasKeys.length) throw new Error("name must produce an alias key");
  const identifiers = [
    ...(Array.isArray(request.identifiers) ? request.identifiers : []),
    ...collectEntityExternalIdentifiers(request.record || {}, entityType, {
      defaultRegistrationScope: String(request.scopeKey || "").startsWith("overseas:")
        ? "overseas"
        : "cn"
    })
  ]
    .filter((item) => item?.type && item?.value)
    .map((item) => ({
      type: String(item.type).trim().toLowerCase(),
      value: String(item.value).trim(),
      key: normalizeExternalIdentifierKey(item.type, item.value),
      scopeKey: String(item.scopeKey || "").trim()
    }));
  return {
    entityType,
    scopeKey,
    names,
    aliasKeys,
    identifiers,
    subjectType: requiredString(request.subjectType, "subjectType"),
    subjectId: requiredString(request.subjectId, "subjectId"),
    subjectRevision: requiredString(request.subjectRevision, "subjectRevision"),
    policyVersion: String(request.policyVersion || DEFAULT_POLICY_VERSION),
    candidateLimit: Math.max(1, Math.min(100, Number(request.candidateLimit) || 20)),
    evidence: request.evidence && typeof request.evidence === "object" ? request.evidence : {}
  };
}

function deterministicIdentifierAssessment(identifierMatches = []) {
  const strong = identifierMatches.filter(({ identifier }) => (
    STRONG_EXTERNAL_IDENTIFIER_TYPES.has(identifier.type)
  ));
  if (!strong.length) return null;
  const identityIds = new Set(strong.map(({ candidate }) => candidate.identityId));
  if (identityIds.size !== 1) {
    return {
      outcome: "manual_review",
      reason: "strong external identifiers resolve to conflicting identities",
      evidence: { identifierConflict: true }
    };
  }
  const identityId = Array.from(identityIds)[0];
  return {
    outcome: "matched",
    identityId,
    confidence: 1,
    reason: "exact strong external identifier match",
    evidence: {
      exactExternalIdentifiers: strong.map(({ identifier }) => ({
        type: identifier.type,
        key: identifier.key,
        scopeKey: identifier.scopeKey
      }))
    }
  };
}

function normalizeAssessment(value, candidates) {
  const assessment = value && typeof value === "object" ? value : {};
  if (assessment.outcome !== "matched") {
    return assessment.outcome === "rejected"
      ? { ...assessment, identityId: "" }
      : { ...assessment, outcome: "manual_review", identityId: "" };
  }
  const identityId = String(assessment.identityId || "");
  const confidence = Number(assessment.confidence);
  const candidateExists = candidates.some((candidate) => candidate.identityId === identityId);
  const hasEvidence = assessment.evidence && Object.keys(assessment.evidence).length > 0;
  if (!candidateExists || !Number.isFinite(confidence) || confidence < AUTO_MATCH_CONFIDENCE || !hasEvidence) {
    return {
      outcome: "manual_review",
      confidence: Number.isFinite(confidence) ? confidence : null,
      evidence: assessment.evidence || {},
      reason: "automatic identity match did not satisfy candidate, confidence and evidence requirements"
    };
  }
  return { ...assessment, identityId, confidence };
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

module.exports = {
  AUTO_MATCH_CONFIDENCE,
  DEFAULT_POLICY_VERSION,
  collectCandidates,
  createEntityPreflightResolutionService,
  deterministicIdentifierAssessment,
  normalizeAssessment,
  normalizeRequest
};
