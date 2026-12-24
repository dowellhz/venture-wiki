"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { runWorkerJob } = require("../ingest/ingest-worker-job-runtime.js");
const {
  IDENTITY_REQUIRED_CODE,
  PERSISTENCE_UNCONFIRMED_CODE,
  RECOVERY_CHECKPOINT_KEY,
  createMaterialVectorIndexRecoveryService,
  planMaterialVectorIndexRecovery
} = require("../ingest/material/material-vector-index-recovery.js");

test("material vector ownership recovery uses a bounded durable delay", () => {
  const now = () => "2026-10-08T00:00:00.000Z";
  const first = planMaterialVectorIndexRecovery({
    job: vectorJob(),
    error: Object.assign(new Error("owner pending"), { code: IDENTITY_REQUIRED_CODE }),
    now
  });
  assert.equal(first.status, "waiting");
  assert.equal(first.retryAttempt, 0);
  assert.equal(first.nextRetryAt, "2026-10-08T00:01:00.000Z");

  const exhausted = planMaterialVectorIndexRecovery({
    job: vectorJob({ _queueFailedRetryAttempt: 3 }),
    error: Object.assign(new Error("owner pending"), { code: IDENTITY_REQUIRED_CODE }),
    now
  });
  assert.equal(exhausted.status, "exhausted");
  assert.equal(exhausted.nextRetryAt, "");
});

test("material vector recovery uses exponential backoff for budget persistence failures", () => {
  const planned = planMaterialVectorIndexRecovery({
    job: vectorJob({ _queueFailedRetryAttempt: 1 }),
    error: Object.assign(new Error("Index model budget persistence unconfirmed"), {
      code: PERSISTENCE_UNCONFIRMED_CODE
    }),
    now: () => "2026-10-08T00:00:00.000Z"
  });

  assert.equal(planned.code, PERSISTENCE_UNCONFIRMED_CODE);
  assert.equal(planned.nextRetryAt, "2026-10-08T00:05:00.000Z");
});

test("material vector recovery reconciles legacy ownership failures and respects next retry time", async () => {
  const queued = [];
  const service = createMaterialVectorIndexRecoveryService({
    readFailedJobs: async () => [
      { ...vectorJob(), status: "failed", error: "索引归属未明确，不能创建独立预算" },
      {
        ...vectorJob({ sourceId: "later" }),
        id: "job_later",
        status: "failed",
        checkpoint: {
          [RECOVERY_CHECKPOINT_KEY]: {
            code: IDENTITY_REQUIRED_CODE,
            status: "waiting",
            nextRetryAt: "2026-10-08T00:01:00.000Z"
          }
        }
      }
    ],
    enqueuePersistedJob: async (...args) => {
      queued.push(args);
      return { ok: true, status: "queued" };
    },
    now: () => "2026-10-08T00:00:30.000Z"
  });

  const result = await service.reconcile();

  assert.equal(result.ok, true);
  assert.equal(result.candidates, 2);
  assert.equal(result.queued, 1);
  assert.equal(result.deferred, 1);
  assert.equal(queued[0][0], "job_material_vector_index_source");
  assert.equal(queued[0][1].retryFailed, true);
  assert.equal(queued[0][1].maxFailedRetries, 3);
});

test("material vector ownership failure checkpoints retry and only fails the source after exhaustion", async () => {
  const checkpoints = [];
  const writes = [];
  const source = { id: "source", title: "Source", archivePath: "/archive/source" };
  const runtime = {
    indexModelBudgetContextService: {
      prepare: async () => ({
        ok: false,
        code: IDENTITY_REQUIRED_CODE,
        error: "索引归属未明确，不能创建独立预算"
      })
    },
    postgresWikiStore: {
      readSourceById: async () => source,
      writeSourceVectorIndexState: async (_sourceId, state) => {
        writes.push(state);
        return { ok: true };
      }
    },
    appendAuditEvent: async () => {},
    now: () => "2026-10-08T00:00:00.000Z"
  };
  const context = {
    executionLease: { jobId: "job_material_vector_index_source", leaseId: "lease" },
    checkpoint: async (patch) => { checkpoints.push(patch); },
    reportProgress() {}
  };

  await assert.rejects(runWorkerJob({ job: vectorJob(), context, runtime }), { code: IDENTITY_REQUIRED_CODE });
  assert.equal(checkpoints[0][RECOVERY_CHECKPOINT_KEY].status, "waiting");
  assert.equal(writes.length, 0);

  await assert.rejects(runWorkerJob({
    job: vectorJob({ _queueFailedRetryAttempt: 3 }),
    context,
    runtime
  }), { code: IDENTITY_REQUIRED_CODE });
  assert.equal(checkpoints[1][RECOVERY_CHECKPOINT_KEY].status, "exhausted");
  assert.equal(writes[0].status, "failed");
  assert.match(writes[0].sourceVersion, /^[a-f0-9]{64}$/u);
});

test("material vector budget persistence abort keeps a durable retry checkpoint", async () => {
  const checkpoints = [];
  const runtime = {
    indexModelBudgetContextService: {
      prepare: async (_job, context) => ({ ok: true, context: {
        ...context,
        signal: AbortSignal.abort(new Error("Index model budget persistence unconfirmed"))
      } })
    },
    appendAuditEvent: async () => {},
    now: () => "2026-10-08T00:00:00.000Z"
  };
  const context = {
    checkpoint: async (patch) => checkpoints.push(patch),
    reportProgress() {}
  };

  await assert.rejects(runWorkerJob({ job: vectorJob(), context, runtime }), /persistence unconfirmed/);

  assert.equal(checkpoints[0][RECOVERY_CHECKPOINT_KEY].code, PERSISTENCE_UNCONFIRMED_CODE);
  assert.equal(checkpoints[0][RECOVERY_CHECKPOINT_KEY].status, "waiting");
});

function vectorJob(payload = {}) {
  return {
    id: "job_material_vector_index_source",
    type: "material-vector-index",
    payload: {
      sourceId: "source",
      archivePath: "/archive/source",
      companyName: "Source",
      ...payload
    }
  };
}

test("material vector recovery preserves the database cause even if the indexer masks the budget abort", async () => {
  const controller = new AbortController();
  const checkpoints = [];
  const runtime = {
    indexModelBudgetContextService: {
      prepare: async () => ({ ok: true, context: { signal: controller.signal } })
    },
    runMaterialVectorIndexJob: async () => {
      controller.abort(Object.assign(new Error("storage rollback"), { code: PERSISTENCE_UNCONFIRMED_CODE, causeCode: "40P01" }));
      throw new Error("generic indexer error");
    },
    now: () => "2026-12-24T00:00:00.000Z"
  };
  const context = { checkpoint: async patch => checkpoints.push(patch) };
  await assert.rejects(runWorkerJob({ job: vectorJob(), context, runtime }), { code: PERSISTENCE_UNCONFIRMED_CODE });
  assert.equal(checkpoints[0][RECOVERY_CHECKPOINT_KEY].causeCode, "40P01");
  assert.equal(checkpoints[0][RECOVERY_CHECKPOINT_KEY].status, "waiting");
});
