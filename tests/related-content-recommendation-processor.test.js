"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createRelatedContentRecommendationProcessor
} = require("../recommendation/related-content-recommendation-processor.js");

test("related content recommendation uses formal graph signals without creating assertions", async () => {
  const processor = createRelatedContentRecommendationProcessor({
    repository: {
      readRelatedContentCandidates: async () => [{
        id: "report_2",
        title: "补充研究",
        entryType: "行业",
        directCount: 0,
        sharedCount: 3,
        contentHash: "report_2_revision"
      }]
    },
    postgresWikiStore: {
      readEntryById: async () => ({
        id: "report_1",
        status: "已发布",
        contentHash: "report_1_revision"
      })
    },
    algorithmVersion: "report_further_reading_v1",
    subjectKind: "report"
  });

  const result = await processor.generate({ subjectRefId: "report_1" });

  assert.equal(result.ok, true);
  assert.equal(result.items[0].candidateRefId, "report_2");
  assert.equal(result.items[0].reasons[0].dimension, "shared_relations");
  assert.equal(result.subjectRevision, "report_1_revision");
});
