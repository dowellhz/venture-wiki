"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createContentRecommendationService,
  generationFreshness
} = require("../recommendation/content-recommendation-service.js");

test("recommendation reads fresh materialized results without computing or enqueueing", async () => {
  let enqueued = 0;
  const service = createContentRecommendationService({
    repository: {
      readCurrentGeneration: async () => ({
        id: "generation_1",
        algorithmVersion: "algorithm_v1",
        generatedAt: "2026-07-31T00:00:00.000Z",
        expiresAt: "2026-08-07T00:00:00.000Z",
        data: { method: "algorithm_v1" },
        results: [{
          candidateRefType: "wiki_entry",
          candidateRefId: "entry_2",
          rank: 1,
          score: 0.86,
          displayPercent: 86,
          reasons: [{ label: "同一赛道" }],
          data: { company: { id: "entry_2", title: "同行公司" } }
        }]
      }),
      enqueueTask: async () => {
        enqueued += 1;
        return { ok: true };
      }
    },
    now: () => new Date("2026-07-31T12:00:00.000Z")
  });

  const result = await service.read({
    recommendationType: "company_similarity",
    subjectRefType: "wiki_entry",
    subjectRefId: "entry_1"
  });

  assert.equal(result.ok, true);
  assert.equal(result.freshness, "fresh");
  assert.equal(result.items[0].company.title, "同行公司");
  assert.equal(enqueued, 0);
});

test("recommendation miss queues a rebuild and returns no synchronous result", async () => {
  let task = null;
  let generated = false;
  const service = createContentRecommendationService({
    repository: {
      readCurrentGeneration: async () => null,
      enqueueTask: async (value) => {
        task = value;
        return { ok: true, task: value };
      }
    },
    processors: {
      company_similarity: {
        generate: async () => {
          generated = true;
          return { ok: true, items: [] };
        }
      }
    }
  });

  const result = await service.read({
    recommendationType: "company_similarity",
    subjectRefType: "wiki_entry",
    subjectRefId: "entry_1"
  });

  assert.equal(result.recommendationStatus, "pending");
  assert.equal(result.freshness, "missing");
  assert.deepEqual(result.items, []);
  assert.equal(generated, false);
  assert.equal(task.subjectRefId, "entry_1");
});

test("recommendation worker publishes a complete generation before completing its task", async () => {
  const calls = [];
  const service = createContentRecommendationService({
    repository: {
      claimTasks: async () => [{
        id: "task_1",
        recommendationType: "company_related_research",
        subjectRefType: "wiki_entry",
        subjectRefId: "company_1",
        attempts: 1
      }],
      publishGeneration: async (generation, items) => {
        calls.push({ type: "publish", generation, items });
        return { ok: true };
      },
      completeTask: async (taskId, data) => {
        calls.push({ type: "complete", taskId, data });
        return { ok: true };
      }
    },
    processors: {
      company_related_research: {
        algorithmVersion: "related_v1",
        subjectRefType: "wiki_entry",
        generate: async () => ({
          ok: true,
          subjectRevision: "revision_1",
          items: [{
            candidateRefType: "wiki_entry",
            candidateRefId: "report_1",
            score: 0.8,
            displayPercent: 80
          }]
        })
      }
    },
    now: () => new Date("2026-07-31T00:00:00.000Z")
  });

  const result = await service.runOnce();

  assert.equal(result.completed, 1);
  assert.deepEqual(calls.map((item) => item.type), ["publish", "complete"]);
  assert.equal(calls[0].items[0].candidateRefId, "report_1");
  assert.equal(calls[1].data.resultCount, 1);
});

test("recommendation freshness preserves only a bounded stale generation", () => {
  const now = new Date("2026-07-31T12:00:00.000Z");
  assert.equal(generationFreshness({
    expiresAt: "2026-07-31T13:00:00.000Z"
  }, { now }), "fresh");
  assert.equal(generationFreshness({
    expiresAt: "2026-07-31T00:00:00.000Z"
  }, { now, staleGraceMs: 24 * 60 * 60 * 1000 }), "stale");
  assert.equal(generationFreshness({
    expiresAt: "2026-07-29T00:00:00.000Z"
  }, { now, staleGraceMs: 24 * 60 * 60 * 1000 }), "expired");
});
