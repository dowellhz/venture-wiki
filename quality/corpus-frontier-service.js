"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { WIKI_LINT_JOB_TYPE } = require("./wiki-lint-job-contract.js");

const CORPUS_FRONTIER_CURSOR_KEY = "corpusFrontierCursorV1";

function createCorpusFrontierService({
  repository,
  enqueuePersistedJob,
  readPendingJobs = async () => [],
  appendAuditEvent = async () => {},
  batchSize = 25,
  maxPendingJobs = 200
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function scanNextBatch({ actor = "Corpus Frontier" } = {}) {
    if (!repository?.readCorpusFrontierBatch
      || !repository?.readCorpusFrontierCursor
      || !repository?.writeCorpusFrontierCursor) {
      return Result.fail("Corpus frontier repository unavailable", { status: "unavailable" });
    }
    if (typeof enqueuePersistedJob !== "function") {
      return Result.fail("Persisted job queue unavailable", { status: "queue_unavailable" });
    }
    const pendingJobs = await readPendingJobs();
    const pending = Array.isArray(pendingJobs) ? pendingJobs.length : 0;
    const remainingCapacity = Math.max(0, Math.max(1, Number(maxPendingJobs) || 200) - pending);
    if (!remainingCapacity) {
      return Result.ok({ status: "backpressured", scanned: 0, queued: 0, duplicates: 0, pending });
    }
    const cursor = normalizeCorpusFrontierCursor(
      await repository.readCorpusFrontierCursor(CORPUS_FRONTIER_CURSOR_KEY)
    );
    const batch = await repository.readCorpusFrontierBatch({
      cursor,
      limit: Math.min(Math.max(1, Number(batchSize) || 25), remainingCapacity)
    });
    if (batch?.ok === false) return batch;
    const changes = Array.isArray(batch?.changes) ? batch.changes : [];
    if (!changes.length) return Result.ok({ status: "idle", cursor, scanned: 0, queued: 0, duplicates: 0 });

    const coalescedChanges = coalesceCorpusChanges(changes);
    let queued = 0;
    let duplicates = 0;
    for (const change of coalescedChanges) {
      const jobId = buildCorpusFrontierJobId(change);
      const result = await enqueuePersistedJob(jobId, {
        type: WIKI_LINT_JOB_TYPE,
        payload: {
          source: "corpus-frontier",
          actor,
          verifyActor: `${actor}复检`,
          autoApply: true,
          entryId: change.entryId,
          entryTitle: change.entryTitle,
          corpusChange: {
            type: change.changeType,
            id: change.changeId,
            changedAt: change.changedAt,
            revision: change.revision
          }
        }
      });
      if (result?.ok === false) {
        await audit.record("corpus.frontier.enqueue_failed", {
          actor,
          jobId,
          entryId: change.entryId,
          changeType: change.changeType,
          changeId: change.changeId,
          cursorRetained: true,
          reason: result.error || "enqueue_failed"
        });
        return Result.fail(result.error || "Corpus frontier enqueue failed", {
          status: "enqueue_failed",
          cursor,
          failedChange: change,
          queued,
          duplicates,
          cursorRetained: true
        });
      }
      if (result?.duplicate) duplicates += 1;
      else queued += 1;
    }

    const nextCursor = cursorFromChange(changes.at(-1));
    const persisted = await repository.writeCorpusFrontierCursor(CORPUS_FRONTIER_CURSOR_KEY, nextCursor);
    if (persisted?.ok === false) {
      return Result.fail(persisted.error || "Corpus frontier cursor write failed", {
        status: "cursor_write_failed",
        cursor,
        nextCursor,
        queued,
        duplicates
      });
    }
    await audit.record("corpus.frontier.batch", {
      actor,
      scanned: changes.length,
      coalesced: coalescedChanges.length,
      queued,
      duplicates,
      previousCursor: cursor,
      cursor: nextCursor
    });
    return Result.ok({ status: "advanced", cursor: nextCursor, scanned: changes.length, coalesced: coalescedChanges.length, queued, duplicates });
  }

  return { scanNextBatch };
}

function buildCorpusFrontierJobId(change = {}) {
  const digest = createHash("sha256").update([
    change.entryId,
    change.revision
  ].join("|")).digest("hex").slice(0, 24);
  return `job_corpus_frontier_${digest}`;
}

function coalesceCorpusChanges(changes = []) {
  const byEntry = new Map();
  for (const change of changes) {
    const key = String(change?.entryId || "").trim();
    if (!key) continue;
    const current = byEntry.get(key);
    if (!current || compareCursorChange(current, change) < 0) byEntry.set(key, change);
  }
  return Array.from(byEntry.values()).sort(compareCursorChange);
}

function compareCursorChange(left = {}, right = {}) {
  return ["changedAt", "changeType", "changeId", "entryId"]
    .map((key) => String(left[key] || "").localeCompare(String(right[key] || "")))
    .find((value) => value !== 0) || 0;
}

function normalizeCorpusFrontierCursor(value = {}) {
  return {
    changedAt: String(value?.changedAt || "1970-01-01T00:00:00.000Z"),
    changeType: String(value?.changeType || ""),
    changeId: String(value?.changeId || ""),
    entryId: String(value?.entryId || "")
  };
}

function cursorFromChange(change = {}) {
  return normalizeCorpusFrontierCursor(change);
}

module.exports = {
  CORPUS_FRONTIER_CURSOR_KEY,
  buildCorpusFrontierJobId,
  coalesceCorpusChanges,
  createCorpusFrontierService,
  cursorFromChange,
  normalizeCorpusFrontierCursor
};
