"use strict";

const { Result } = require("../shared/result.js");

function createCompanySimilarityRecommendationProcessor({
  dynamicService,
  postgresWikiStore,
  recommendationType,
  subjectRefType,
  algorithmVersion,
  readSubjectRevision,
  readCorpusVersion
} = {}) {
  async function generate({ subjectRefId } = {}) {
    const result = await dynamicService.findSimilarCompanies(subjectRefId, { limit: 10 });
    if (result.ok === false) return result;
    const subjectRevision = readSubjectRevision
      ? await readSubjectRevision(subjectRefId)
      : "";
    return Result.ok({
      algorithmVersion,
      subjectRevision,
      corpusVersion: String(result.cache?.corpusVersion || await readCorpusVersion?.() || ""),
      feedbackRevision: String(result.feedbackRevision || ""),
      items: (result.items || []).map((item) => ({
        candidateRefType: item.company?.refType || subjectRefType,
        candidateRefId: item.company?.id || "",
        score: item.score,
        displayPercent: item.matchPercent ?? item.scorePercent,
        reasons: item.reasons || [],
        data: item
      })),
      data: responseMetadata(result)
    });
  }

  return {
    algorithmVersion,
    generate,
    postgresWikiStore,
    readCorpusVersion,
    recommendationType,
    subjectRefType
  };
}

function createMaterializedCompanySimilarityService({
  recommendationService,
  feedbackService,
  recommendationType,
  subjectRefType
} = {}) {
  async function findSimilarCompanies(entryId, options = {}) {
    const result = await recommendationService.read({
      recommendationType,
      subjectRefType,
      subjectRefId: entryId,
      limit: options.limit || 10
    });
    if (result.ok === false) return result;
    return {
      ...result,
      entryId: result.subjectRefId,
      refType: subjectRefType,
      dynamic: false
    };
  }

  async function recordFeedback(payload = {}) {
    if (!feedbackService?.recordFeedback) {
      return Result.fail("similarity feedback service unavailable");
    }
    const result = await feedbackService.recordFeedback(payload);
    if (result.ok === false) return result;
    await recommendationService.enqueue({
      recommendationType,
      subjectRefType,
      subjectRefId: payload.entryId || payload.targetId,
      reason: "feedback_changed",
      actor: payload.actor || "company.similarity.feedback"
    });
    return result;
  }

  return { findSimilarCompanies, recordFeedback };
}

function responseMetadata(result = {}) {
  const {
    items: _items,
    cache: _cache,
    ok: _ok,
    entryId: _entryId,
    refType: _refType,
    ...metadata
  } = result;
  return { ...metadata, dynamic: false };
}

module.exports = {
  createCompanySimilarityRecommendationProcessor,
  createMaterializedCompanySimilarityService,
  responseMetadata
};
