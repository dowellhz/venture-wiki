"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  createRelationProjectionWorkerService: createWorker,
  defaultRetryPolicy
} = require("../content-relation/relation-projection-worker-service.js");
const {
  transitionProjectionTask
} = require("../content-relation/relation-projection-task-state-machine.js");

function createRelationProjectionWorkerService(deps) {
  let claimed = false;
  const claim = deps.repository.claimProjectionTasks;
  return createWorker({ ...deps,
    executionService: { run: async (_task, fn) => fn({}) },
    repository: { ...deps.repository, claimProjectionTasks: async options => {
      if (claimed) return [];
      claimed = true;
      return claim(options);
    } }
  });
}

test("projection task state machine makes retry and exhaustion explicit", () => {
  assert.equal(transitionProjectionTask({ status: "pending", attempts: 0 }, "claim").status, "running");
  assert.equal(transitionProjectionTask({ status: "running" }, "fail").status, "failed");
  assert.equal(transitionProjectionTask({ status: "running" }, "exhaust").status, "dead_letter");
  assert.equal(transitionProjectionTask({ status: "completed" }, "claim").ok, false);
});

test("projection worker completes claimed entry tasks", async () => {
  const completed = [];
  const service = createRelationProjectionWorkerService({
    repository: {
      claimProjectionTasks: async () => [{
        id: "task_1",
        ownerType: "wiki_entry",
        ownerId: "entry_1",
        projectorKey: "authoritative_entry_v1",
        status: "running",
        attempts: 1,
        data: { actor: "发布人" }
      }],
      completeProjectionTask: async (id, payload) => { completed.push({ id, payload }); return Result.ok(); },
      failProjectionTask: async () => assert.fail("failure path should not run")
    },
    projectionService: {
      projectEntry: async (entryId, options) => Result.ok({ entryId, actor: options.actor })
    },
    now: () => new Date("2026-07-16T00:00:00.000Z")
  });

  const result = await service.runOnce();

  assert.equal(result.ok, true);
  assert.equal(result.completed, 1);
  assert.equal(completed[0].id, "task_1");
  assert.equal(completed[0].payload.result.actor, "发布人");
});

test("projection worker dead-letters exhausted tasks", async () => {
  const failures = [];
  const service = createRelationProjectionWorkerService({
    repository: {
      claimProjectionTasks: async () => [{
        id: "task_5",
        ownerType: "wiki_entry",
        ownerId: "entry_5",
        projectorKey: "authoritative_entry_v1",
        status: "running",
        attempts: 5,
        data: {}
      }],
      completeProjectionTask: async () => assert.fail("completion path should not run"),
      failProjectionTask: async (id, payload) => { failures.push({ id, payload }); return Result.ok(); }
    },
    projectionService: {
      projectEntry: async () => Result.fail("projection failed")
    },
    now: () => new Date("2026-07-16T00:00:00.000Z")
  });

  const result = await service.runOnce();

  assert.equal(result.failed, 1);
  assert.equal(failures[0].payload.terminal, true);
  assert.equal(failures[0].payload.nextAttemptAt, null);
});

test("projection retry policy uses bounded exponential delay", () => {
  const current = new Date("2026-07-16T00:00:00.000Z");
  assert.equal(
    defaultRetryPolicy({ attempts: 2 }, new Error("x"), current).nextAttemptAt,
    "2026-07-16T00:00:30.000Z"
  );
  assert.equal(defaultRetryPolicy({ attempts: 5 }, new Error("x"), current).terminal, true);
});

test("projection worker queues and executes AI extraction as an independent task", async () => {
  const enqueued = [];
  const extracted = [];
  const completed = [];
  const service = createRelationProjectionWorkerService({
    repository: {
      enqueueProjectionTask: async (task) => {
        enqueued.push(task);
        return Result.ok({ task: { id: `task_${enqueued.length}`, ...task } });
      },
      claimProjectionTasks: async () => [{
        id: "task_extract",
        ownerType: "wiki_entry",
        ownerId: "report_1",
        projectorKey: "ai_relation_extraction_v1",
        status: "running",
        attempts: 1,
        data: {}
      }],
      completeProjectionTask: async (id) => { completed.push(id); return Result.ok(); },
      failProjectionTask: async () => assert.fail("failure path should not run")
    },
    projectionService: {
      projectEntry: async () => assert.fail("authoritative projector should not run")
    },
    extractionService: {
      isEnabled: () => true,
      extractEntry: async (entryId) => {
        extracted.push(entryId);
        return Result.ok({ entryId, candidates: 2 });
      }
    }
  });

  const queued = await service.enqueueEntry("report_1", { actor: "发布人" });
  const drained = await service.runOnce();

  assert.equal(queued.tasks.length, 2);
  assert.equal(enqueued[1].projectorKey, "ai_relation_extraction_v1");
  assert.deepEqual(extracted, ["report_1"]);
  assert.equal(drained.completed, 1);
  assert.deepEqual(completed, ["task_extract"]);
});

test("projection worker waits for search indexing before planning and refreshing incoming owners", async () => {
  const enqueued = [];
  const fanout = [];
  const planned = [];
  const service = createRelationProjectionWorkerService({
    repository: {
      readEntryProjectionTarget: async () => ({
        sourceRevision: "hash_1",
        isContentConnectable: true
      }),
      enqueueProjectionTask: async (task) => {
        enqueued.push(task);
        return Result.ok({ task: { id: `task_${enqueued.length}`, ...task } });
      },
      enqueueIncomingContentConnectionTasks: async (input) => {
        fanout.push(input);
        return Result.ok({ enqueued: 1 });
      },
      claimProjectionTasks: async () => [{
        id: "task_connection",
        ownerType: "wiki_entry",
        ownerId: "report_1",
        projectorKey: "content_connection_planner_v1",
        sourceRevision: "hash_1",
        status: "running",
        attempts: 1,
        data: {}
      }],
      completeProjectionTask: async () => Result.ok(),
      failProjectionTask: async () => assert.fail("failure path should not run")
    },
    projectionService: {},
    connectionPlannerService: {
      isEnabled: () => true,
      planEntry: async (entryId, options) => {
        planned.push({ entryId, options });
        return Result.ok({ entryId });
      }
    },
    contentConnectionsEnabled: true
  });

  const projected = await service.enqueueEntry("report_1");
  assert.equal(
    projected.tasks.some((task) => task.projectorKey === "content_connection_planner_v1"),
    false
  );
  assert.deepEqual(fanout, []);
  const queued = await service.enqueueEntryConnections("report_1", {
    reason: "search-index-completed"
  });
  const drained = await service.runOnce();

  assert.equal(queued.task.projectorKey, "content_connection_planner_v1");
  assert.equal(enqueued.at(-1).reason, "search-index-completed");
  assert.deepEqual(fanout, [{ targetEntryId: "report_1", limit: 100 }]);
  assert.equal(drained.completed, 1);
  assert.equal(planned[0].options.sourceRevision, "hash_1");
});

test("projection worker skips connection enqueue for non-connectable entries", async () => {
  let enqueued = false;
  const service = createRelationProjectionWorkerService({
    repository: {
      readEntryProjectionTarget: async () => ({
        sourceRevision: "hash_1",
        isContentConnectable: false
      }),
      enqueueProjectionTask: async () => {
        enqueued = true;
        return Result.ok({});
      }
    },
    projectionService: {},
    connectionPlannerService: { isEnabled: () => true },
    contentConnectionsEnabled: true
  });

  const result = await service.enqueueEntryConnections("company_1");

  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "entry-type-not-connectable");
  assert.equal(enqueued, false);
});

test("projection reconciliation combines authoritative and extraction tasks", async () => {
  const service = createRelationProjectionWorkerService({
    repository: {
      enqueueMissingEntryProjectionTasks: async (options) => {
        assert.equal(options.projectionVersion, "authoritative_v2");
        assert.deepEqual(options.projectorKeys, ["projector_a"]);
        return Result.ok({ enqueued: 3 });
      },
      enqueueMissingEntryExtractionTasks: async () => Result.ok({ enqueued: 2 })
    },
    projectionService: {
      authoritativeProjectorKeys: ["projector_a"],
      projectionVersion: "authoritative_v2"
    },
    extractionService: { isEnabled: () => true }
  });

  const result = await service.reconcile();

  assert.equal(result.enqueued, 5);
  assert.equal(result.authoritative, 3);
  assert.equal(result.extraction, 2);
});

test("projection worker leaves AI tasks queued when extraction is disabled", async () => {
  let claimOptions = null;
  const service = createRelationProjectionWorkerService({
    repository: {
      claimProjectionTasks: async (options) => {
        claimOptions = options;
        return [];
      },
      enqueueMissingEntryProjectionTasks: async () => Result.ok({ enqueued: 1 })
    },
    projectionService: {
      authoritativeProjectorKeys: ["projector_a"],
      projectionVersion: "authoritative_v2"
    },
    extractionService: { isEnabled: () => true },
    aiExtractionEnabled: false
  });

  const reconciled = await service.reconcile();
  await service.runOnce();

  assert.equal(reconciled.authoritative, 1);
  assert.equal(reconciled.extraction, 0);
  assert.equal(claimOptions.includeAiExtraction, false);
});

test("projection worker automatically reviews pending candidates without projection tasks", async () => {
  const calls = [];
  const service = createRelationProjectionWorkerService({
    repository: {
      claimProjectionTasks: async () => []
    },
    projectionService: {},
    autoReviewService: {
      reviewPending: async (options) => {
        calls.push(options);
        return Result.ok({ processed: 3, confirmed: 2, rejected: 1, failed: 0 });
      }
    }
  });

  const result = await service.runOnce({ autoReviewLimit: 50 });

  assert.deepEqual(calls, [{ limit: 50 }]);
  assert.equal(result.autoReview.processed, 3);
});

test("projection worker queues, reconciles, and executes US funding projections", async () => {
  const enqueued = [];
  const projected = [];
  const service = createRelationProjectionWorkerService({
    repository: {
      enqueueProjectionTask: async (task) => {
        enqueued.push(task);
        return Result.ok({ task: { id: "task_us", ...task } });
      },
      enqueueMissingEntryProjectionTasks: async () => Result.ok({ enqueued: 0 }),
      enqueueMissingUsCompanyProjectionTasks: async () => Result.ok({ enqueued: 2 }),
      claimProjectionTasks: async () => [{
        id: "task_us",
        ownerType: "us_company",
        ownerId: "us_company_1",
        projectorKey: "us_company_funding_v1",
        status: "running",
        attempts: 1,
        data: {}
      }],
      completeProjectionTask: async () => Result.ok(),
      failProjectionTask: async () => assert.fail("failure path should not run")
    },
    projectionService: {
      projectUsCompany: async (companyId) => {
        projected.push(companyId);
        return Result.ok({ companyId });
      }
    }
  });

  const queued = await service.enqueueUsCompany("us_company_1");
  const reconciled = await service.reconcile();
  const drained = await service.runOnce();

  assert.equal(queued.task.ownerType, "us_company");
  assert.equal(enqueued[0].projectorKey, "us_company_funding_v1");
  assert.equal(reconciled.usFunding, 2);
  assert.deepEqual(projected, ["us_company_1"]);
  assert.equal(drained.completed, 1);
});

test("projection worker queues and executes the persisted industry research graph", async () => {
  const enqueued = [];
  const rebuilt = [];
  const service = createRelationProjectionWorkerService({
    repository: {
      readEntryProjectionTarget: async () => ({
        sourceRevision: "content_hash_1",
        isIndustryReport: true
      }),
      enqueueProjectionTask: async (task) => {
        enqueued.push(task);
        return Result.ok({ task: { id: `task_${enqueued.length}`, ...task } });
      },
      claimProjectionTasks: async () => [{
        id: "task_graph",
        ownerType: "wiki_entry",
        ownerId: "report_1",
        projectorKey: "industry_research_graph_v1",
        status: "running",
        attempts: 1,
        data: { actor: "发布人" }
      }],
      completeProjectionTask: async () => Result.ok(),
      failProjectionTask: async () => assert.fail("failure path should not run")
    },
    projectionService: {
      projectEntry: async () => Result.ok({})
    },
    researchGraphService: {
      rebuildReportGraph: async (entryId, options) => {
        rebuilt.push({ entryId, actor: options.actor });
        return Result.ok({ entryId });
      }
    }
  });

  const queued = await service.enqueueEntry("report_1", { actor: "发布人" });
  const drained = await service.runOnce();

  assert.equal(queued.tasks.length, 2);
  assert.equal(enqueued[0].sourceRevision, "content_hash_1");
  assert.equal(enqueued[1].projectorKey, "industry_research_graph_v1");
  assert.deepEqual(rebuilt, [{ entryId: "report_1", actor: "发布人" }]);
  assert.equal(drained.completed, 1);
});

test("projection worker stops creating legacy graph tasks after cutover", async () => {
  const enqueued = [];
  const service = createRelationProjectionWorkerService({
    repository: {
      readEntryProjectionTarget: async () => ({
        sourceRevision: "content_hash_1",
        isIndustryReport: true
      }),
      enqueueProjectionTask: async (task) => {
        enqueued.push(task);
        return Result.ok({ task: { id: `task_${enqueued.length}`, ...task } });
      }
    },
    projectionService: {
      projectEntry: async () => Result.ok({})
    },
    researchGraphService: {
      isWriteEnabled: () => false,
      rebuildReportGraph: async () => assert.fail("legacy graph must not rebuild")
    }
  });

  const queued = await service.enqueueEntry("report_1");
  assert.equal(queued.tasks.length, 1);
  assert.equal(enqueued[0].projectorKey, "authoritative_entry_v1");
});
