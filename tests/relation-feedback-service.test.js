"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createRelationFeedbackService
} = require("../content-relation/relation-feedback-service.js");

test("relation feedback service queues disputed relations for review", async () => {
  let saved;
  const service = createRelationFeedbackService({
    repository: {
      upsertRelationFeedback: async (feedback) => {
        saved = feedback;
        return { ok: true, feedback };
      }
    },
    id: () => "feedback_1",
    now: () => "2026-07-18T00:00:00.000Z"
  });

  const result = await service.record({
    relationId: "relation_1",
    ownerRefType: "wiki_entry",
    ownerRefId: "entry_1",
    decision: "dispute",
    actor: "admin"
  });

  assert.equal(result.ok, true);
  assert.equal(saved.status, "pending");
  assert.equal(saved.decision, "dispute");
});

test("relation feedback service records confirmations without opening a review", async () => {
  let saved;
  const service = createRelationFeedbackService({
    repository: {
      upsertRelationFeedback: async (feedback) => {
        saved = feedback;
        return { ok: true };
      }
    }
  });

  await service.record({
    relationId: "relation_1",
    ownerRefType: "wiki_entry",
    ownerRefId: "entry_1",
    decision: "confirm"
  });

  assert.equal(saved.status, "recorded");
});
