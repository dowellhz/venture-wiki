"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  enqueueEntrySearchIndexJob,
  prepareEntrySearchIndexJob
} = require("./entry-search-index-job.js");

function createEntrySearchIndexBackfillService({
  repository,
  readEntryById,
  enqueuePersistedJob,
  appendAuditEvent = async () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function run({
    execute = false,
    entryIds = [],
    entryType = "",
    limit = 5
  } = {}) {
    if (!repository?.listMissingIndexEntries) {
      return Result.fail("entry search index backfill repository unavailable");
    }
    const candidates = await repository.listMissingIndexEntries({
      entryIds,
      entryType,
      limit
    });
    if (!execute) {
      return Result.ok({
        dryRun: true,
        candidateCount: candidates.length,
        candidates
      });
    }
    const summary = {
      dryRun: false,
      candidateCount: candidates.length,
      queued: 0,
      duplicates: 0,
      failures: [],
      candidates
    };
    for (const candidate of candidates) {
      try {
        const entry = await readEntryById?.(candidate.entryId);
        if (!entry) throw new Error("Entry not found");
        const job = prepareEntrySearchIndexJob({
          entry,
          reason: "missing-search-index-backfill"
        });
        const queued = await enqueueEntrySearchIndexJob(job, {
          enqueuePersistedJob,
          appendAuditEvent
        });
        if (queued?.ok === false) throw new Error(queued.error || "queue failed");
        if (queued?.duplicate) summary.duplicates += 1;
        else summary.queued += 1;
      } catch (error) {
        summary.failures.push({
          entryId: candidate.entryId,
          error: error?.message || String(error)
        });
      }
    }
    await audit.record("entry.search_index.backfill_completed", {
      actor: "条目检索索引回填",
      candidateCount: summary.candidateCount,
      queued: summary.queued,
      duplicates: summary.duplicates,
      failureCount: summary.failures.length
    }).catch(() => {});
    if (summary.failures.length) {
      return Result.fail("one or more entry search index jobs failed to queue", summary);
    }
    return Result.ok(summary);
  }

  return { run };
}

module.exports = { createEntrySearchIndexBackfillService };
