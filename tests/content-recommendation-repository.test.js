"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresContentRecommendationRepository
} = require("../storage/postgres/recommendation/postgres-content-recommendation-repository.js");

test("recommendation repository atomically retires and publishes one complete generation", async () => {
  const calls = [];
  const repository = createPostgresContentRecommendationRepository({
    postgresWikiStore: {
      withClient: async (handler) => handler({
        query: async (sql, params) => {
          calls.push({ sql, params });
          return { rows: [] };
        }
      })
    }
  });

  const result = await repository.publishGeneration({
    id: "generation_1",
    recommendationType: "company_similarity",
    subjectRefType: "wiki_entry",
    subjectRefId: "company_1",
    generatedAt: "2026-07-31T00:00:00.000Z",
    expiresAt: "2026-08-07T00:00:00.000Z"
  }, [{
    id: "result_1",
    candidateRefType: "wiki_entry",
    candidateRefId: "company_2",
    rank: 1,
    displayPercent: 88
  }]);

  assert.equal(result.ok, true);
  assert.match(calls[1].sql, /pg_advisory_xact_lock/);
  assert.match(calls[2].sql, /status = 'retired'/);
  assert.match(calls[3].sql, /INSERT INTO content_recommendation_generations/);
  assert.match(calls[4].sql, /INSERT INTO content_recommendation_results/);
  assert.match(calls.at(-1).sql, /COMMIT/);
});

test("recommendation repository claims runnable tasks with skip locked", async () => {
  const calls = [];
  const repository = createPostgresContentRecommendationRepository({
    postgresWikiStore: {
      withClient: async (handler) => handler({
        query: async (sql, params) => {
          calls.push({ sql, params });
          return { rows: [] };
        }
      })
    }
  });

  const tasks = await repository.claimTasks({ limit: 7 });

  assert.deepEqual(tasks, []);
  assert.match(calls[1].sql, /FOR UPDATE SKIP LOCKED/);
  assert.match(calls[1].sql, /status IN \('pending', 'failed'\)/);
  assert.deepEqual(calls[1].params, [7]);
});

test("related content recommendation query ranks direct and shared formal graph signals", async () => {
  let call = null;
  const repository = createPostgresContentRecommendationRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        call = { sql, params };
        return { rows: [] };
      }
    }
  });

  await repository.readRelatedContentCandidates({
    subjectEntryId: "report_1",
    candidateTypes: ["report", "brief"],
    limit: 5
  });

  assert.match(call.sql, /direct_candidates/);
  assert.match(call.sql, /shared_candidates/);
  assert.match(call.sql, /content_relation_assertions/);
  assert.deepEqual(call.params, ["report_1", ["report", "brief"], 5]);
});
