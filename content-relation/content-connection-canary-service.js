"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { PLANNER_KEY } = require("./content-connection-planner-service.js");

function createContentConnectionCanaryService({
  repository,
  enqueueEntryConnections,
  appendAuditEvent = async () => {},
  now = () => new Date()
} = {}) {
  async function preview(options = {}) {
    if (!repository?.listContentConnectionCanaryEntries) {
      return Result.fail("Content connection canary repository is unavailable");
    }
    try {
      const selection = normalizeSelection(options);
      const entries = await repository.listContentConnectionCanaryEntries(selection);
      return Result.ok({
        dryRun: true,
        selection,
        entries,
        metrics: summarizeSelection(entries)
      });
    } catch (error) {
      return Result.fail(error);
    }
  }

  async function execute(options = {}) {
    if (options.execute !== true) {
      return Result.fail("Content connection canary execution requires execute=true");
    }
    if (typeof enqueueEntryConnections !== "function") {
      return Result.fail("Content connection canary execution is unavailable");
    }
    const selected = await preview(options);
    if (selected.ok === false) return selected;
    const batchId = String(options.batchId || "").trim() || createBatchId(now());
    const results = [];
    for (const entry of selected.entries) {
      results.push(await processEntry(entry, options));
    }
    return Result.ok({
      dryRun: false,
      batchId,
      selection: selected.selection,
      results,
      metrics: summarizeExecution(results)
    });
  }

  async function processEntry(entry, options) {
    if (!entry.searchIndexReady) {
      return entryResult(entry, {
        status: "deferred",
        reason: "search-index-not-ready"
      });
    }
    try {
      const queued = await enqueueEntryConnections(entry.entryId, {
        actor: options.actor || "内容连接灰度"
      });
      if (queued?.ok !== true) {
        return entryResult(entry, { status: "failed", error: queued?.error || "Content connection enqueue unconfirmed" });
      }
      if (queued.skipped) {
        return entryResult(entry, { status: "no_op", reason: queued.reason || "planner-disabled" });
      }
      const task = queued.task;
      if (!task?.id || !["pending", "running", "failed", "completed", "dead_letter"].includes(task.status)) {
        return entryResult(entry, { status: "failed", error: "Content connection task receipt is invalid" });
      }
      return entryResult(entry, {
        status: task.status === "completed" ? "completed" : task.status === "dead_letter" ? "blocked" : "queued",
        taskId: task.id,
        taskStatus: task.status,
        deduplicated: queued.deduplicated === true,
        reason: task.status === "dead_letter" ? "task-exhausted" : ""
      });
    } catch (error) {
      return entryResult(entry, {
        status: "failed",
        error: error?.message || String(error)
      });
    }
  }

  const audit = createAuditRecorder(appendAuditEvent);
  return {
    preview,
    execute: audit.withAudit(execute, {
      eventType: "content_relation.connection_canary.dispatched",
      detail: ({ result }) => ({
        batchId: result?.batchId || "",
        selection: result?.selection || {},
        metrics: result?.metrics || {},
        results: (result?.results || []).map(auditResult)
      })
    })
  };
}

function normalizeSelection(options = {}) {
  return {
    limit: clampInteger(options.limit, 5, 1, 20),
    recentDays: clampInteger(options.recentDays, 30, 1, 365),
    entryType: "行业",
    renderMode: "markdown",
    publishedOnly: true,
    projectorKey: PLANNER_KEY,
    scope: normalizeScope(options.scope)
  };
}

function normalizeScope(value) {
  const scope = String(value || "recent_industry").trim().toLowerCase();
  return [
    "recent_industry",
    "paper",
    "prospectus",
    "historical",
    "brief",
    "all"
  ].includes(scope) ? scope : "recent_industry";
}

function summarizeSelection(entries = []) {
  return {
    selectedEntries: entries.length,
    recentEntries: entries.filter((entry) => entry.recent).length,
    contentIsolatedEntries: entries.filter((entry) => entry.contentIsolated).length,
    searchIndexReadyEntries: entries.filter((entry) => entry.searchIndexReady).length,
    searchIndexMissingEntries: entries.filter((entry) => !entry.searchIndexReady).length
  };
}

function summarizeExecution(results = []) {
  return {
    selectedEntries: results.length,
    attemptedEntries: results.filter((item) => item.status !== "deferred").length,
    queuedEntries: countStatus(results, "queued"),
    completedEntries: countStatus(results, "completed"),
    blockedEntries: countStatus(results, "blocked"),
    noOpEntries: countStatus(results, "no_op"),
    deferredEntries: countStatus(results, "deferred"),
    failedEntries: countStatus(results, "failed")
  };
}

function entryResult(entry = {}, detail = {}) {
  return {
    entryId: entry.entryId,
    title: entry.title,
    selectionReasons: entry.selectionReasons || [],
    status: detail.status || "no_op",
    reason: detail.reason || "",
    taskId: detail.taskId || "",
    taskStatus: detail.taskStatus || "",
    deduplicated: detail.deduplicated === true,
    error: String(detail.error || "")
  };
}

function createBatchId(value) {
  const timestamp = value instanceof Date ? value : new Date(value || Date.now());
  return `content_connection_canary_${timestamp.toISOString().replace(/[^0-9]/g, "").slice(0, 17)}`;
}

function clampInteger(value, fallback, minimum, maximum) {
  const parsed = Number.parseInt(value, 10);
  const resolved = Number.isInteger(parsed) ? parsed : fallback;
  return Math.max(minimum, Math.min(resolved, maximum));
}

function countStatus(items, status) {
  return items.filter((item) => item.status === status).length;
}

function auditResult(item = {}) {
  return {
    entryId: item.entryId || "",
    title: item.title || "",
    status: item.status || "",
    reason: item.reason || "",
    taskId: item.taskId || "",
    taskStatus: item.taskStatus || "",
    deduplicated: item.deduplicated === true,
    error: String(item.error || "").slice(0, 500)
  };
}

module.exports = {
  createContentConnectionCanaryService,
  normalizeScope,
  normalizeSelection,
  summarizeExecution,
  summarizeSelection
};
