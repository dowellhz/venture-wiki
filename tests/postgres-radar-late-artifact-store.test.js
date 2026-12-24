"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { createPostgresRadarLateArtifactStore } = require("../storage/postgres/radar/postgres-radar-late-artifact-store.js");

test("late artifact store rejects unbound identities before opening a transaction", async () => {
  const store = createPostgresRadarLateArtifactStore({
    query: async () => assert.fail("invalid writes must not query"),
    withClient: async () => assert.fail("invalid writes must not open a transaction")
  });
  const result = await store.writeLateRadarModelArtifact({ taskId: "task" }, { body: "late" }, {
    requestKey: "invalid", artifactKind: "model-response", inputRevision: "revision"
  });
  assert.equal(result.code, "RADAR_LATE_ARTIFACT_IDENTITY_INVALID");
});

test("late artifact reads verify immutable payload integrity and remain read-only", async () => {
  const value = { body: "retained", warnings: [] };
  const payload = stableSerialize(value);
  const digest = createHash("sha256").update(payload).digest("hex");
  const requestKey = "a".repeat(64);
  const store = createPostgresRadarLateArtifactStore({
    withClient: async () => assert.fail("reads do not open a transaction"),
    query: async () => ({ rows: [{
      task_id: "task", request_key: requestKey, job_id: "job", lease_id: "lease",
      candidate_key: "candidate", artifact_kind: "model-response", input_revision: requestKey,
      budget_request_revision: requestKey, reservation_id: "reservation", digest,
      byte_size: Buffer.byteLength(payload), metadata: {},
      created_at: new Date("2026-10-01T00:00:00.000Z"), retired_at: null, payload
    }] })
  });
  const result = await store.readLateRadarModelArtifact({ taskId: "task", requestKey });
  assert.equal(result.ok, true);
  assert.equal(result.readOnly, true);
  assert.deepEqual(result.value, value);
});

test("late artifact reads report an intentional payload retirement instead of corruption", async () => {
  const requestKey = "a".repeat(64);
  const store = createPostgresRadarLateArtifactStore({
    withClient: async () => assert.fail("reads do not open a transaction"),
    query: async () => ({ rows: [{
      task_id: "task", request_key: requestKey, job_id: "job", lease_id: "lease",
      candidate_key: "candidate", artifact_kind: "model-response", input_revision: requestKey,
      budget_request_revision: requestKey, reservation_id: "reservation", digest: requestKey,
      byte_size: 10, metadata: {}, created_at: new Date("2026-01-01T00:00:00.000Z"),
      retired_at: new Date("2026-10-01T00:00:00.000Z"), payload: null
    }] })
  });
  const result = await store.readLateRadarModelArtifact({ taskId: "task", requestKey });
  assert.equal(result.ok, false);
  assert.equal(result.code, "RADAR_LATE_ARTIFACT_RETIRED");
});

test("a verified late callback safely binds a historical published-job receipt", async () => {
  const statements = [];
  const requestKey = "a".repeat(64), budgetRevision = "b".repeat(64);
  const execution = { kind: "classification-job", taskId: "task", candidateKey: "candidate",
    entryId: "entry", jobId: "job", leaseId: "lease" };
  const ledger = { version: 1, taskId: "task", startedAt: 1,
    limits: { maxCalls: 2, maxTokens: 1000, maxDurationMs: 1000 }, calls: [{
      id: "reservation", attemptId: JSON.stringify(["job", "lease"]), operation: "classification",
      model: "model", requestRevision: budgetRevision, reservedTokens: 100,
      status: "reserved", startedAt: 2
    }] };
  const query = async (sql, params = []) => {
    statements.push({ sql, params });
    if (sql.includes("FROM wiki_job_execution_receipts") && sql.includes("FOR UPDATE")) return { rows: [{
      job_id: "job", lease_id: "lease", job_type: "company-directory-classification",
      terminal_status: "failed", task_id: "", candidate_key: "", attempt_id: "job", entry_id: "entry"
    }] };
    if (sql.includes("FROM wiki_pipeline_stage_checkpoints") && sql.includes("FOR UPDATE")) return { rows: [{
      namespace: "radar-model-budget-v1", owner_type: "radar_candidate", owner_id: "candidate",
      data: ledger, revision: 1, now_ms: "10"
    }] };
    if (sql.startsWith("UPDATE wiki_job_execution_receipts")) return { rows: [{ job_id: "job" }] };
    if (sql.startsWith("UPDATE wiki_pipeline_stage_checkpoints")) return { rows: [{ revision: 2 }] };
    if (sql.startsWith("SELECT * FROM wiki_task_artifact_owners")) return { rows: [{
      max_artifact_bytes: 10000, max_task_bytes: 10000, max_artifacts: 10,
      used_bytes: 0, used_count: 0, used_bindings: 0, retired_at: null
    }] };
    if (sql.startsWith("SELECT digest,byte_size FROM wiki_task_artifact_bindings")) return { rows: [] };
    if (sql.startsWith("SELECT byte_size,payload FROM wiki_task_artifacts")) return { rows: [] };
    if (sql.startsWith("INSERT INTO wiki_late_task_artifacts")) return { rows: [{ task_id: "task" }] };
    return { rows: [] };
  };
  const store = createPostgresRadarLateArtifactStore({ query, withClient: run => run({ query }) });
  const result = await store.writeLateRadarModelArtifact(execution, { body: "late" }, {
    requestKey, artifactKind: "model-response", inputRevision: "entry-revision",
    budgetRequestRevision: budgetRevision, reservationId: "reservation"
  });

  assert.equal(result.ok, true);
  assert.equal(result.retained, true);
  assert.ok(statements.some(item => item.sql === "SET LOCAL lock_timeout = '2s'"));
  assert.ok(statements.some(item => item.sql === "SET LOCAL statement_timeout = '10s'"));
  const upgrade = statements.find(item => item.sql.startsWith("UPDATE wiki_job_execution_receipts"));
  assert.deepEqual(upgrade.params, ["job", "lease", "task", "candidate"]);
  assert.equal(statements.at(-1).sql, "COMMIT");
});
