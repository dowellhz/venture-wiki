"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createRelationLintSnapshotService
} = require("../content-relation/relation-lint-snapshot-service.js");

test("relation lint snapshot classifies facts, stale editorial edges and strong candidates", async () => {
  const service = createRelationLintSnapshotService({
    repository: {
      readLintRelationRecords: async () => ({
        relations: [{
          id: "fact_1",
          predicate: "company_classified_as_industry",
          ownerId: "company_1",
          sourceRevision: "company_rev_1",
          subject: {
            refType: "wiki_entry",
            refId: "company_1",
            lifecycleStatus: "active"
          },
          object: {
            refType: "industry",
            refId: "robotics",
            lifecycleStatus: "active"
          },
          data: {}
        }, {
          id: "editorial_1",
          predicate: "content_supplements_content",
          ownerId: "report_1",
          sourceRevision: "old_report_revision",
          subject: {
            refType: "wiki_entry",
            refId: "report_1",
            lifecycleStatus: "active"
          },
          object: {
            refType: "wiki_entry",
            refId: "report_2",
            lifecycleStatus: "inactive"
          },
          data: { targetEntryRevision: "report_rev_2" }
        }],
        candidates: [{
          id: "candidate_1",
          ownerId: "report_1",
          predicate: "report_compares_report",
          candidateType: "editorial_connection",
          data: { targetEntryId: "report_2" }
        }]
      })
    }
  });

  const snapshot = await service.readSnapshot({
    entries: [{
      id: "company_1",
      type: "公司",
      status: "已发布",
      contentHash: "company_rev_1"
    }, {
      id: "report_1",
      type: "行业",
      status: "已发布",
      contentHash: "report_rev_1"
    }, {
      id: "report_2",
      type: "行业",
      status: "已发布",
      contentHash: "report_rev_2"
    }]
  });

  assert.equal(snapshot.available, true);
  assert.equal(snapshot.byEntryId.company_1.factCount, 1);
  assert.equal(snapshot.byEntryId.report_1.editorialCount, 1);
  assert.equal(snapshot.byEntryId.report_1.broken.length, 1);
  assert.equal(snapshot.byEntryId.report_1.stale.length, 1);
  assert.equal(snapshot.byEntryId.report_1.strongCandidates[0].targetEntryId, "report_2");
  assert.match(snapshot.revision, /^lint_rel_/);
});
