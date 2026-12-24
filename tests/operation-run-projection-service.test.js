"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createOperationRunProjectionService,
  parseOperationRunId
} = require("../operations/operation-run-projection-service.js");
const { createCache } = require("../shared/cache.js");

test("operation projection distinguishes retained drafts from execution failures", async () => {
  const service = createOperationRunProjectionService({
    now: () => new Date("2026-07-31T10:00:00.000Z"),
    readJobStatus: async () => ({
      ok: true,
      activeJobs: [],
      completedJobs: [{
        jobId: "job_draft",
        type: "ingest-materials",
        status: "completed",
        outcome: "completed",
        result: {
          ok: true,
          draftId: "draft_1",
          entryId: "",
          autoApproved: false,
          entryTitle: "示例公司"
        },
        completedAt: "2026-07-31T09:00:00.000Z"
      }, {
        jobId: "job_failed",
        type: "company-ingest",
        status: "failed",
        outcome: "execution_failed",
        error: "模型服务不可用",
        completedAt: "2026-07-31T08:00:00.000Z"
      }]
    })
  });

  const result = await service.listRuns({ sources: ["job"] });

  assert.equal(result.ok, true);
  assert.equal(result.runs[0].outcome, "draft_blocked");
  assert.equal(result.runs[0].blocking, true);
  assert.match(result.runs[0].message, /草稿已保留/);
  assert.deepEqual(result.runs[0].actions, [{
    id: "open_draft:draft_1",
    type: "open_draft",
    targetId: "draft_1",
    label: "查看保留草稿",
    targetTitle: "示例公司"
  }]);
  assert.equal(result.runs[1].outcome, "execution_failed");
  assert.equal(result.runs[1].state, "failed");
});

test("operation projection aggregates sources and degrades per source", async () => {
  const service = createOperationRunProjectionService({
    now: () => "2026-07-31T10:00:00.000Z",
    readJobStatus: async () => ({
      activeJobs: [{
        jobId: "job_running",
        type: "company-ingest",
        status: "running",
        payload: { companyName: "示例科技" },
        startedAt: "2026-07-31T09:59:00.000Z",
        progress: { message: "正在审计事实", updatedAt: "2026-07-31T10:00:00.000Z" }
      }],
      completedJobs: []
    }),
    readLintStatus: async () => {
      throw new Error("lint database timeout");
    },
    readRadarStatus: async () => ({
      financingRadar: {
        runs: [{
          id: "radar_1",
          status: "succeeded",
          reason: "schedule",
          found: 3,
          stored: 2,
          startedAt: "2026-07-31T08:00:00.000Z",
          finishedAt: "2026-07-31T08:02:00.000Z"
        }]
      }
    }),
    readUsCompanyRadarRuns: async () => ({
      runs: []
    }),
    readBatchIngestStatus: async () => ({
      ok: true,
      batches: []
    }),
    readRelationTasks: async () => [{
      id: "crt_1",
      status: "failed",
      ownerType: "wiki_entry",
      ownerId: "entry_1",
      projectorKey: "authoritative_entry_v1",
      attempts: 2,
      error: "temporary failure",
      nextAttemptAt: "2026-07-31T10:05:00.000Z",
      updatedAt: "2026-07-31T09:58:00.000Z"
    }]
  });

  const result = await service.listRuns({ allowCommands: true });

  assert.equal(result.ok, true);
  assert.deepEqual(result.runs.map((run) => run.source), [
    "job",
    "content_relation",
    "financing_radar"
  ]);
  assert.deepEqual(result.runs[0].actions, [{
    id: "cancel_job:job_running",
    type: "cancel_job",
    targetId: "job_running",
    label: "终止任务"
  }]);
  assert.equal(result.runs[1].outcome, "retry_scheduled");
  assert.equal(result.runs[1].blocking, false);
  assert.deepEqual(result.runs[1].actions, [{
    id: "open_entry:entry_1",
    type: "open_entry",
    targetId: "entry_1",
    label: "查看关联条目",
    targetTitle: "entry_1"
  }]);
  assert.equal(result.runs[2].actions[0].targetId, "radar");
  assert.deepEqual(result.warnings, [{
    source: "wiki_lint",
    error: "lint database timeout"
  }]);
});

test("operation projection reads job detail from the authoritative job service", async () => {
  const calls = [];
  const service = createOperationRunProjectionService({
    readJobStatus: async (payload) => {
      calls.push(payload);
      return {
        ok: true,
        jobId: "job_1",
        status: "running",
        type: "company-ingest",
        progressEvents: [{ stage: "fetch", message: "正在抓取" }]
      };
    }
  });

  const result = await service.getRun("job:job_1", { sources: ["job"] });

  assert.equal(result.ok, true);
  assert.equal(result.run.id, "job:job_1");
  assert.deepEqual(calls, [{ jobId: "job_1" }]);
});

test("operation projection hides command actions unless explicitly authorized", async () => {
  const service = createOperationRunProjectionService({
    readJobStatus: async () => ({
      activeJobs: [{
        jobId: "job_running",
        status: "running"
      }],
      completedJobs: []
    })
  });

  const reader = await service.listRuns({ sources: ["job"] });
  const administrator = await service.listRuns({
    sources: ["job"],
    allowCommands: true
  });

  assert.deepEqual(reader.runs[0].actions, []);
  assert.equal(administrator.runs[0].actions[0].type, "cancel_job");
});

test("operation projection does not offer local cancellation for persisted running jobs", async () => {
  const service = createOperationRunProjectionService({
    readJobStatus: async () => ({
      activeJobs: [{
        jobId: "job_detached",
        status: "running",
        persisted: true,
        resumable: true
      }],
      completedJobs: []
    })
  });

  const result = await service.listRuns({
    sources: ["job"],
    allowCommands: true
  });

  assert.deepEqual(result.runs[0].actions, []);
  assert.equal(result.runs[0].metrics.cancelable, false);
  assert.equal(result.runs[0].metrics.executionControl, "external_or_recovery");
});

test("operation projection coalesces concurrent source reads within the polling cache window", async () => {
  let reads = 0;
  let clock = 1000;
  const service = createOperationRunProjectionService({
    sourceCache: createCache({
      ttlMs: 1000,
      maxSize: 8,
      now: () => clock
    }),
    readJobStatus: async () => {
      reads += 1;
      await new Promise((resolve) => setImmediate(resolve));
      return { activeJobs: [], completedJobs: [] };
    }
  });

  const results = await Promise.all(Array.from(
    { length: 20 },
    () => service.listRuns({ sources: ["job"], limit: 100 })
  ));

  assert.equal(results.every((result) => result.ok), true);
  assert.equal(reads, 1);
  await service.listRuns({ sources: ["job"], limit: 100 });
  assert.equal(reads, 1);
  clock += 1001;
  await service.listRuns({ sources: ["job"], limit: 100 });
  assert.equal(reads, 2);
});

test("operation run id parser rejects unknown or malformed sources", () => {
  assert.deepEqual(parseOperationRunId("wiki_lint:lint_1"), {
    source: "wiki_lint",
    nativeId: "lint_1"
  });
  assert.equal(parseOperationRunId("unknown:1"), null);
  assert.equal(parseOperationRunId("missing-separator"), null);
});
