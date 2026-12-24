"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { buildSearchDocumentSourceHash } = require("./entry-search-document-service.js");

const { ENTRY_SEARCH_INDEX_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");

function prepareEntrySearchIndexJob({
  entry = null,
  entryId = "",
  sourceRevision = "",
  reason = "",
  now = () => new Date().toISOString()
} = {}) {
  const id = String(entryId || entry?.id || "").trim();
  if (!id) return null;
  const explicitRevision = String(sourceRevision || "").trim();
  const sourceHash = explicitRevision || (entry
    ? buildSearchDocumentSourceHash(entry)
    : createHash("sha256").update(`${id}:${now()}`).digest("hex"));
  return {
    jobId: buildEntrySearchIndexJobId(id, sourceHash),
    type: ENTRY_SEARCH_INDEX_JOB_TYPE,
    payload: {
      entryId: id,
      sourceHash,
      reason: String(reason || ""),
      queuedAt: now()
    }
  };
}

async function enqueueEntrySearchIndexJob(job = {}, {
  enqueuePersistedJob = null,
  appendAuditEvent = async () => {}
} = {}) {
  if (!job?.jobId || job.type !== ENTRY_SEARCH_INDEX_JOB_TYPE) {
    return Result.fail("entry search index job required");
  }
  if (typeof enqueuePersistedJob !== "function") {
    return Result.fail("entry search index queue unavailable");
  }
  const result = await enqueuePersistedJob(job.jobId, {
    type: ENTRY_SEARCH_INDEX_JOB_TYPE,
    payload: job.payload
  });
  await createAuditRecorder(appendAuditEvent).record("entry.search_index.queued", {
    actor: "条目检索索引",
    entryId: job.payload.entryId,
    sourceHash: job.payload.sourceHash,
    jobId: job.jobId,
    duplicate: Boolean(result?.duplicate)
  }).catch(() => {});
  return result;
}

async function runEntrySearchIndexJob({
  job = {},
  entrySearchIndexService,
  completionService = null,
  context = {}
} = {}) {
  const entryId = String(job.payload?.entryId || "").trim();
  if (!entryId) return Result.fail("entryId required");
  if (!entrySearchIndexService?.indexEntry) {
    return Result.fail("entry search index service unavailable", { entryId });
  }
  const indexed = await entrySearchIndexService.indexEntry({ entryId, context });
  if (indexed?.ok === false || !completionService?.afterIndex) return indexed;
  const completed = await completionService.afterIndex({ entryId, context });
  if (completed?.ok === false) {
    return Result.fail(completed.error || "entry search index completion failed", {
      entryId,
      indexed: true,
      indexResult: indexed,
      contentConnections: completed.contentConnections
    });
  }
  return Result.ok({
    ...indexed,
    contentConnections: completed
  });
}

function buildEntrySearchIndexJobId(entryId = "", sourceHash = "") {
  const safeId = String(entryId || "")
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .slice(0, 100);
  const revision = String(sourceHash || "").slice(0, 16) || "current";
  return `job_entry_search_index_${safeId || "entry"}_${revision}`;
}

module.exports = {
  ENTRY_SEARCH_INDEX_JOB_TYPE,
  buildEntrySearchIndexJobId,
  enqueueEntrySearchIndexJob,
  prepareEntrySearchIndexJob,
  runEntrySearchIndexJob
};
