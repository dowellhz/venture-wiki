"use strict";

const { Result } = require("../shared/result.js");

function createRelatedContentRecommendationProcessor({
  repository,
  postgresWikiStore,
  algorithmVersion,
  subjectRefType = "wiki_entry",
  subjectKind = "report",
  candidateTypes = ["report", "brief"]
} = {}) {
  async function generate({ subjectRefId } = {}) {
    const subject = await postgresWikiStore?.readEntryById?.(subjectRefId);
    if (!subject || subject.status !== "已发布") return Result.fail("Recommendation subject not found");
    const candidates = await repository.readRelatedContentCandidates({
      subjectEntryId: subjectRefId,
      candidateTypes,
      limit: 10
    });
    return Result.ok({
      algorithmVersion,
      subjectRevision: String(subject.contentHash || subject.updatedAt || ""),
      corpusVersion: await readCorpusVersion(),
      items: candidates.map((candidate) => {
        const score = Math.min(1, candidate.directCount * 0.7 + candidate.sharedCount * 0.15);
        return {
          candidateRefType: "wiki_entry",
          candidateRefId: candidate.id,
          score,
          displayPercent: Math.round(score * 100),
          reasons: recommendationReasons(candidate),
          data: {
            title: candidate.title,
            type: candidate.entryType,
            refType: "wiki_entry",
            contentRevision: candidate.contentHash || String(candidate.updatedAt || "")
          }
        };
      }),
      data: { method: algorithmVersion, dynamic: false }
    });
  }

  async function readCorpusVersion() {
    return repository.readRelatedContentCorpusVersion
      ? String(await repository.readRelatedContentCorpusVersion() || "")
      : "";
  }

  return {
    algorithmVersion,
    candidateTypes,
    generate,
    readCorpusVersion,
    subjectKind,
    subjectRefType
  };
}

function recommendationReasons(candidate = {}) {
  const reasons = [];
  if (candidate.directCount > 0) {
    reasons.push({
      dimension: "formal_relation",
      label: "存在已确认的直接内容或实体关系",
      matches: [String(candidate.directCount)]
    });
  }
  if (candidate.sharedCount > 0) {
    reasons.push({
      dimension: "shared_relations",
      label: `共享 ${candidate.sharedCount} 个正式关系节点`,
      matches: [String(candidate.sharedCount)]
    });
  }
  return reasons;
}

module.exports = {
  createRelatedContentRecommendationProcessor,
  recommendationReasons
};
