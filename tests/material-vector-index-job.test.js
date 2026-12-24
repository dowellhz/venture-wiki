const test = require("node:test");
const assert = require("node:assert/strict");
const {
  VECTOR_INDEX_JOB_TYPE,
  buildMaterialVectorIndexJobId,
  enqueueMaterialVectorIndexJob,
  prepareMaterialVectorIndexJob,
  runMaterialVectorIndexJob
} = require("../ingest/material/material-vector-index-job.js");

test("material vector index job marks source queued then succeeded", async () => {
  let source = {
    id: "src_job",
    title: "索引资料",
    archivePath: "/tmp/archive/src_job"
  };
  const job = prepareMaterialVectorIndexJob({ source, companyName: "索引公司" });
  const writes = [];

  assert.equal(source.vectorIndex.status, "queued");
  assert.equal(job.type, "material-vector-index");

  const result = await runMaterialVectorIndexJob({
    job: { id: job.jobId, payload: job.payload },
    materialVectorIndexer: {
      indexArchivedMaterial: async ({ source: jobSource, companyName, archivePath }) => {
        assert.equal(jobSource.id, "src_job");
        assert.equal(companyName, "索引公司");
        assert.equal(archivePath, "/tmp/archive/src_job");
        return { ok: true, documents: 2, chunks: 5 };
      }
    },
    readSourceById: async () => source,
    writeSourceVectorIndexState: async (_id, vectorIndex) => {
      const nextSource = { ...source, vectorIndex };
      source = { ...nextSource, vectorIndex: { ...nextSource.vectorIndex } };
      writes.push(source.vectorIndex.status);
      return { ok: true };
    },
    now: () => "2026-07-02T00:00:00.000Z"
  });

  assert.equal(result.ok, true);
  assert.equal(source.vectorIndex.status, "succeeded");
  assert.equal(source.vectorIndex.documents, 2);
  assert.equal(source.vectorIndex.chunks, 5);
  assert.deepEqual(writes, ["running", "succeeded"]);
});

test("material vector index job preserves indexed totals after an unchanged run", async () => {
  let source = { id: "src_unchanged", archivePath: "/tmp/archive/src_unchanged" };
  const job = prepareMaterialVectorIndexJob({ source, companyName: "索引公司" });
  const result = await runMaterialVectorIndexJob({
    job: { id: job.jobId, payload: job.payload },
    materialVectorIndexer: {
      indexArchivedMaterial: async () => ({
        ok: true,
        documents: 0,
        chunks: 0,
        totalDocuments: 2,
        totalChunks: 5
      })
    },
    readSourceById: async () => source,
    writeSourceVectorIndexState: async (_id, vectorIndex) => {
      const nextSource = { ...source, vectorIndex }; source = structuredClone(nextSource); return { ok: true }; },
    now: () => "2026-07-02T00:00:00.000Z"
  });

  assert.equal(result.vectorIndex.documents, 2);
  assert.equal(result.vectorIndex.chunks, 5);
  assert.equal(result.vectorIndex.indexedDocuments, 0);
  assert.equal(result.vectorIndex.indexedChunks, 0);
});

test("material vector index job retries reconciliation conflicts with a fresh index run", async () => {
  let attempts = 0;
  const audits = [];
  const result = await runMaterialVectorIndexJob({
    job: { id: "job_retry", payload: { sourceId: "s", archivePath: "/a", source: { id: "s" } } },
    materialVectorIndexer: {
      indexArchivedMaterial: async () => {
        attempts += 1;
        return attempts < 3
          ? { ok: false, retryable: true, reason: "vector-reconciliation-conflict" }
          : { ok: true, documents: 1, chunks: 2 };
      }
    },
    retrySleep: async () => {},
    appendAuditEvent: async (type) => audits.push(type),
    now: () => "2026-07-21T00:00:00.000Z"
  });

  assert.equal(result.ok, true);
  assert.equal(attempts, 3);
  assert.deepEqual(audits, [
    "postgres.vector_index.conflict_retry",
    "postgres.vector_index.conflict_retry"
  ]);
});

test("material vector index job validates preparation and stable ids", () => {
  assert.equal(prepareMaterialVectorIndexJob(), null);
  assert.equal(prepareMaterialVectorIndexJob({ source: { id: "s" } }), null);
  assert.equal(buildMaterialVectorIndexJobId(" source / 中文 "), "job_material_vector_index_source_");
  assert.equal(buildMaterialVectorIndexJobId(), "job_material_vector_index_source");
  const source = { id: "s1", title: "Title", sourceType: "upload", originalPath: "/o", archivePath: "/a" };
  const job = prepareMaterialVectorIndexJob({ source, now: () => "now" });
  assert.equal(job.payload.companyName, "Title");
  assert.equal(job.payload.source.type, "upload");
});

test("material vector index enqueue covers invalid, unavailable and duplicate queues", async () => {
  assert.match((await enqueueMaterialVectorIndexJob()).error, /required/);
  const audits = [];
  const job = { jobId: "j1", type: VECTOR_INDEX_JOB_TYPE, payload: { sourceId: "s1" } };
  assert.deepEqual(await enqueueMaterialVectorIndexJob(job, { appendAuditEvent: async (type) => audits.push(type) }), {
    ok: false, skipped: true, reason: "queue-unavailable"
  });
  const result = await enqueueMaterialVectorIndexJob(job, {
    enqueuePersistedJob: async (id, input) => ({ ok: true, id, status: "running", duplicate: true, input }),
    appendAuditEvent: async (type) => audits.push(type)
  });
  assert.equal(result.duplicate, true);
  assert.deepEqual(audits, ["postgres.vector_index.queue_unavailable", "postgres.vector_index.queued"]);
});

test("material vector index runner validates inputs and maps skipped results", async () => {
  await assert.rejects(runMaterialVectorIndexJob(), /sourceId required/);
  await assert.rejects(runMaterialVectorIndexJob({ job: { payload: { sourceId: "s" } } }), /archivePath required/);
  await assert.rejects(runMaterialVectorIndexJob({ job: { payload: { sourceId: "s", archivePath: "/a" } } }), /does not support/);
  const result = await runMaterialVectorIndexJob({
    job: { payload: { sourceId: "s", archivePath: "/a", companyName: "Acme", source: { id: "s" } } },
    materialVectorIndexer: { indexArchivedMaterial: async () => ({ ok: false, skipped: true }) },
    now: () => "now"
  });
  assert.equal(result.vectorIndex.status, "skipped");
});

test("material vector index runner persists and audits failures", async () => {
  const writes = [];
  const audits = [];
  await assert.rejects(runMaterialVectorIndexJob({
    job: { id: "job", payload: { sourceId: "s", archivePath: "/a" } },
    materialVectorIndexer: { indexArchivedMaterial: async () => { throw new Error("embedding down"); } },
    writeSourceVectorIndexState: async (_id, state) => { writes.push(state.status); return { ok: true }; },
    appendAuditEvent: async (type) => audits.push(type), now: () => "now"
  }), /embedding down/);
  assert.deepEqual(writes, ["running", "failed"]);
  assert.deepEqual(audits, ["postgres.vector_index.job_failed"]);
});

test("material vector index runner fails after reconciliation retries are exhausted", async () => {
  let attempts = 0;
  const writes = [];
  await assert.rejects(runMaterialVectorIndexJob({
    job: { id: "job_conflict", payload: { sourceId: "s", archivePath: "/a", source: { id: "s" } } },
    materialVectorIndexer: {
      indexArchivedMaterial: async () => {
        attempts += 1;
        return { ok: false, retryable: true, reason: "vector-reconciliation-conflict" };
      }
    },
    retrySleep: async () => {},
    writeSourceVectorIndexState: async (_id, state) => { writes.push(state.status); return { ok: true }; },
    now: () => "2026-07-21T00:00:00.000Z"
  }), /vector-reconciliation-conflict/);
  assert.equal(attempts, 3);
  assert.deepEqual(writes, ["running", "failed"]);
});
