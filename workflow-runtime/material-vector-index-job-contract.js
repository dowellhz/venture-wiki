"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

const { VECTOR_INDEX_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");

async function enqueueMaterialVectorIndexJob(job = {}, {
  enqueuePersistedJob = null,
  appendAuditEvent = async () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  if (!job?.jobId || job.type !== VECTOR_INDEX_JOB_TYPE) return Result.fail("vector index job required");
  if (typeof enqueuePersistedJob !== "function") {
    await audit.record("postgres.vector_index.queue_unavailable", {
      actor: "资料向量索引",
      sourceId: job.payload?.sourceId || "",
      companyName: job.payload?.companyName || "",
      archivePath: job.payload?.archivePath || ""
    }).catch(() => {});
    return { ok: false, skipped: true, reason: "queue-unavailable" };
  }
  const result = await enqueuePersistedJob(job.jobId, {
    type: VECTOR_INDEX_JOB_TYPE,
    payload: job.payload
  });
  await audit.record("postgres.vector_index.queued", {
    actor: "资料向量索引",
    sourceId: job.payload.sourceId,
    companyName: job.payload.companyName,
    archivePath: job.payload.archivePath,
    jobId: job.jobId,
    status: result?.status || "",
    duplicate: Boolean(result?.duplicate)
  }).catch(() => {});
  return result;
}

module.exports = { VECTOR_INDEX_JOB_TYPE, enqueueMaterialVectorIndexJob };
