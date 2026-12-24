"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanySimilarityRecommendationProcessor,
  createMaterializedCompanySimilarityService
} = require("../recommendation/company-similarity-recommendation-service.js");

test("similarity processor converts the dynamic algorithm output into persistable results", async () => {
  const processor = createCompanySimilarityRecommendationProcessor({
    dynamicService: {
      findSimilarCompanies: async () => ({
        ok: true,
        method: "similarity_v1",
        cache: { corpusVersion: "corpus_1" },
        items: [{
          company: { id: "company_2", title: "同行公司" },
          score: 0.9,
          matchPercent: 88,
          reasons: [{ label: "产品相似" }]
        }]
      })
    },
    algorithmVersion: "similarity_v1",
    subjectRefType: "wiki_entry",
    readSubjectRevision: async () => "subject_revision_1"
  });

  const result = await processor.generate({ subjectRefId: "company_1" });

  assert.equal(result.corpusVersion, "corpus_1");
  assert.equal(result.subjectRevision, "subject_revision_1");
  assert.equal(result.items[0].candidateRefId, "company_2");
  assert.equal(result.items[0].displayPercent, 88);
});

test("materialized similarity query never invokes the dynamic ranking algorithm", async () => {
  let read = null;
  const service = createMaterializedCompanySimilarityService({
    recommendationType: "company_similarity",
    subjectRefType: "wiki_entry",
    recommendationService: {
      read: async (options) => {
        read = options;
        return { ok: true, subjectRefId: options.subjectRefId, items: [] };
      }
    }
  });

  const result = await service.findSimilarCompanies("company_1", { limit: 5 });

  assert.equal(result.dynamic, false);
  assert.equal(read.recommendationType, "company_similarity");
  assert.equal(read.limit, 5);
});
