"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createKnowledgeMaintenanceSchedulerRuntime
} = require("../scripts/knowledge-maintenance-scheduler-runtime.js");

test("maintenance scheduler runtime owns all three drains and releases timers", async () => {
  const cleared = [];
  const created = [];
  const calls = [];
  const store = {
    isEnabled: () => true,
    query: async () => ({ rows: [] }),
    readDraftArchivalCandidates: async () => [],
    archiveDraftRecord: async () => ({ ok: true })
  };
  const contentRelationRepository = { kind: "content-relation" };
  const recommendationRepository = { kind: "recommendation" };
  const researchGraphPort = { kind: "research-graph" };
  const runtime = createKnowledgeMaintenanceSchedulerRuntime({
    postgresWikiStore: store,
    contentRelationRepository,
    recommendationRepository,
    researchGraphPort,
    appendAuditEvent: async () => {},
    now: () => "2026-10-05T00:00:00.000Z",
    env: {
      CONTENT_RELATION_WORKER_ENABLED: "1",
      CONTENT_RECOMMENDATION_WORKER_ENABLED: "1",
      DRAFT_REVIEW_RETENTION_DAYS: "7"
    },
    timers: {
      setInterval: () => {
        const timer = { id: created.length + 1, unref() {} };
        created.push(timer);
        return timer;
      },
      clearInterval: (handle) => cleared.push(handle)
    },
    factories: {
      createResearchGraphService: (options) => {
        assert.equal(options.runtimePort, researchGraphPort);
        return {};
      },
      createPostgresContentRelationRepository: () => {
        throw new Error("injected content relation repository should be used");
      },
      createContentRelationService: (options) => {
        assert.equal(options.repository, contentRelationRepository);
        return ({
        isEnabled: () => true,
        isWorkerEnabled: () => true,
        isReconciliationEnabled: () => false,
        runWorkerOnce: async () => { calls.push("relation"); return { ok: true }; }
        });
      },
      createRecommendationRuntime: (options) => {
        assert.equal(options.recommendationRepository, recommendationRepository);
        return ({
        recommendationService: {
          isWorkerEnabled: () => true,
          isReconciliationEnabled: () => false,
          runOnce: async () => { calls.push("recommendation"); return { ok: true }; }
        }
        });
      },
      createStaleDraftArchivalService: () => ({
        archiveExpiredDrafts: async () => { calls.push("retention"); return { ok: true }; }
      })
    }
  });
  await runtime.start();
  await new Promise((resolve) => setImmediate(resolve));
  runtime.close();
  assert.deepEqual(calls.sort(), ["recommendation", "relation", "retention"]);
  assert.equal(created.length, 3);
  assert.deepEqual(cleared, created);
});
