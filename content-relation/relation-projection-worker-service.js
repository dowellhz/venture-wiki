"use strict";

const { Result } = require("../shared/result.js");
const { transitionProjectionTask } = require("./relation-projection-task-state-machine.js");
const {
  createContentConnectionTaskService
} = require("./content-connection-task-service.js");
const {
  createUsCompanyRelationProjectionQueueService
} = require("./us-company-relation-projection-queue-service.js");

function createRelationProjectionWorkerService({
  repository,
  executionService,
  projectionService,
  extractionService = null,
  connectionPlannerService = null,
  autoReviewService = null,
  researchGraphService = null,
  connectionTaskService = null,
  usCompanyProjectionQueueService = null,
  aiExtractionEnabled = true,
  workerEnabled = true,
  contentConnectionsEnabled = false,
  logger = null,
  now = () => new Date(),
  retryPolicy = defaultRetryPolicy
} = {}) {
  let running = false;
  const contentConnectionTasks = connectionTaskService || createContentConnectionTaskService({
    repository,
    connectionPlannerService,
    enabled: contentConnectionsEnabled && workerEnabled
  });
  const usCompanyProjectionQueue = usCompanyProjectionQueueService
    || createUsCompanyRelationProjectionQueueService({ repository });

  async function enqueueEntry(entryId, options = {}) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId is required");
    const target = repository.readEntryProjectionTarget
      ? await repository.readEntryProjectionTarget(id)
      : null;
    const sourceRevision = options.sourceRevision || target?.sourceRevision || "";
    const tasks = [];
    const authoritative = await repository.enqueueProjectionTask({
      ownerType: "wiki_entry",
      ownerId: id,
      projectorKey: "authoritative_entry_v1",
      sourceRevision,
      actor: options.actor || ""
    });
    if (authoritative.ok === false) return authoritative;
    tasks.push({ ...authoritative.task, deduplicated: authoritative.deduplicated === true });
    if (aiExtractionEnabled && extractionService?.isEnabled?.()) {
      const extracted = await repository.enqueueProjectionTask({
        ownerType: "wiki_entry",
        ownerId: id,
        projectorKey: "ai_relation_extraction_v1",
        sourceRevision,
        actor: options.actor || ""
      });
      if (extracted.ok === false) return extracted;
      tasks.push({ ...extracted.task, deduplicated: extracted.deduplicated === true });
    }
    if (target?.isIndustryReport
      && researchGraphService?.rebuildReportGraph
      && researchGraphService.isWriteEnabled?.() !== false) {
      const graph = await repository.enqueueProjectionTask({
        ownerType: "wiki_entry",
        ownerId: id,
        projectorKey: "industry_research_graph_v1",
        sourceRevision,
        actor: options.actor || ""
      });
      if (graph.ok === false) return graph;
      tasks.push({ ...graph.task, deduplicated: graph.deduplicated === true });
    }
    return Result.ok({
      task: tasks[0],
      tasks,
      deduplicated: tasks.every((task) => task?.deduplicated === true)
    });
  }

  async function enqueueEntryExtraction(entryId, options = {}) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId is required");
    if (!workerEnabled || !aiExtractionEnabled || !extractionService?.isEnabled?.()) {
      return Result.fail("关系抽取 worker 未启用", { code: "RELATION_EXTRACTION_UNAVAILABLE" });
    }
    const target = await repository.readEntryProjectionTarget(id);
    if (!target) return Result.fail("Entry not found");
    const result = await repository.enqueueProjectionTask({ ownerType: "wiki_entry", ownerId: id,
      projectorKey: "ai_relation_extraction_v1", sourceRevision: target.sourceRevision || "",
      actor: options.actor || "关系抽取", reason: "manual-extraction" });
    if (result?.ok !== true) return result || Result.fail("关系抽取任务持久化未确认");
    return Result.ok({ ...result, entryId: id,
      queued: ["pending", "running", "failed"].includes(result.task?.status),
      taskId: result.task?.id || "" });
  }

  async function runOnce(options = {}) {
    if (running) return Result.ok({ skipped: true, reason: "already-running", processed: 0 });
    running = true;
    const summary = { processed: 0, completed: 0, failed: 0, conflicts: 0, tasks: [], autoReview: null };
    try {
      const limit = Math.max(1, Math.min(Number(options.limit || 10), 50));
      for (let index = 0; index < limit; index += 1) {
        const [task] = await repository.claimProjectionTasks({
          limit: 1,
          includeAiExtraction: aiExtractionEnabled,
          includeContentConnections: contentConnectionsEnabled
        });
        if (!task) break;
        summary.processed += 1;
        try {
          if (!executionService?.run) throw new Error("关系投影执行租约服务未装配");
          const result = await executionService.run(task, context => executeTask(task, context));
          if (result?.ok === false) throw new Error(result.error || "content relation projection failed");
          assertTransition(task, "complete");
          const completed = await repository.completeProjectionTask(task.id, {
            result, executionId: task.data?.executionId
          });
          if (completed?.ok !== true) {
            summary.conflicts += 1;
            summary.tasks.push({ id: task.id, status: "completion_unconfirmed", ownerId: task.ownerId,
              error: completed?.error || "关系投影完成写入未确认" });
            continue;
          }
          summary.completed += 1;
          summary.tasks.push({ id: task.id, status: "completed", ownerId: task.ownerId });
        } catch (error) {
          const retry = retryPolicy(task, error, now());
          assertTransition(task, retry.terminal ? "exhaust" : "fail", { error: error?.message });
          const failed = await repository.failProjectionTask(task.id, {
            error: error?.message || String(error),
            nextAttemptAt: retry.nextAttemptAt,
            terminal: retry.terminal,
            executionId: task.data?.executionId
          });
          if (failed?.ok !== true) {
            summary.conflicts += 1;
            summary.tasks.push({ id: task.id, status: "failure_unconfirmed", ownerId: task.ownerId,
              error: failed?.error || "关系投影失败写入未确认" });
            continue;
          }
          summary.failed += 1;
          summary.tasks.push({
            id: task.id,
            status: retry.terminal ? "failed_terminal" : "failed",
            ownerId: task.ownerId,
            error: error?.message || String(error)
          });
          logger?.warn?.("内容关系投影失败", { taskId: task.id, ownerId: task.ownerId, error });
        }
      }
      if (autoReviewService?.reviewPending) {
        summary.autoReview = await autoReviewService.reviewPending({
          limit: Math.max(1, Math.min(Number(options.autoReviewLimit || 200), 200))
        });
      }
      return Result.ok(summary);
    } finally {
      running = false;
    }
  }

  async function reconcile(options = {}) {
    const authoritative = await repository.enqueueMissingEntryProjectionTasks({
      limit: Math.max(1, Math.min(Number(options.limit || 500), 5000)),
      projectorKeys: projectionService.authoritativeProjectorKeys || [],
      projectionVersion: projectionService.projectionVersion || ""
    });
    if (authoritative.ok === false) return authoritative;
    const extraction = aiExtractionEnabled && extractionService?.isEnabled?.()
      ? await repository.enqueueMissingEntryExtractionTasks({
        limit: Math.max(1, Math.min(Number(options.limit || 500), 5000)),
        extractorVersion: extractionService.extractorVersion || ""
      })
      : Result.ok({ enqueued: 0, ownerIds: [] });
    if (extraction.ok === false) return extraction;
    const contentConnections = contentConnectionsEnabled && connectionPlannerService?.isEnabled?.()
      ? await repository.enqueueMissingContentConnectionTasks({
          limit: Math.max(1, Math.min(Number(options.limit || 500), 5000)),
          plannerVersion: connectionPlannerService.plannerVersion || ""
        })
      : Result.ok({ enqueued: 0, ownerIds: [] });
    if (contentConnections.ok === false) return contentConnections;
    const usFunding = repository.enqueueMissingUsCompanyProjectionTasks
      ? await repository.enqueueMissingUsCompanyProjectionTasks({
          limit: Math.max(1, Math.min(Number(options.limit || 500), 5000))
        })
      : Result.ok({ enqueued: 0, ownerIds: [] });
    if (usFunding.ok === false) return usFunding;
    const researchGraph = researchGraphService?.rebuildReportGraph
      && researchGraphService.isWriteEnabled?.() !== false
      && repository.enqueueMissingResearchGraphProjectionTasks
      ? await repository.enqueueMissingResearchGraphProjectionTasks({
          limit: Math.max(1, Math.min(Number(options.limit || 500), 5000))
        })
      : Result.ok({ enqueued: 0, ownerIds: [] });
    if (researchGraph.ok === false) return researchGraph;
    return Result.ok({
      enqueued: Number(authoritative.enqueued || 0)
        + Number(extraction.enqueued || 0)
        + Number(contentConnections.enqueued || 0)
        + Number(usFunding.enqueued || 0)
        + Number(researchGraph.enqueued || 0),
      authoritative: authoritative.enqueued || 0,
      extraction: extraction.enqueued || 0,
      contentConnections: contentConnections.enqueued || 0,
      usFunding: usFunding.enqueued || 0,
      researchGraph: researchGraph.enqueued || 0
    });
  }

  async function executeTask(task, executionContext) {
    const context = {
      ...executionContext,
      actor: task.data?.actor || "关系投影 worker",
      sourceRevision: task.sourceRevision || ""
    };
    if (task.ownerType === "wiki_entry" && task.projectorKey === "authoritative_entry_v1") {
      return projectionService.projectEntry(task.ownerId, context);
    }
    if (task.ownerType === "wiki_entry"
      && task.projectorKey === "ai_relation_extraction_v1"
      && extractionService?.extractEntry) {
      return extractionService.extractEntry(task.ownerId, context);
    }
    if (task.ownerType === "wiki_entry"
      && task.projectorKey === "content_connection_planner_v1"
      && connectionPlannerService?.planEntry) {
      return connectionPlannerService.planEntry(task.ownerId, context);
    }
    if (task.ownerType === "wiki_entry"
      && task.projectorKey === "industry_research_graph_v1"
      && researchGraphService?.rebuildReportGraph) {
      return researchGraphService.rebuildReportGraph(task.ownerId, context);
    }
    if (task.ownerType === "us_company"
      && task.projectorKey === "us_company_funding_v1"
      && projectionService.projectUsCompany) {
      return projectionService.projectUsCompany(task.ownerId, context);
    }
    return Result.fail(`unsupported relation projector: ${task.projectorKey}`);
  }

  return {
    enqueueEntry,
    enqueueEntryExtraction,
    enqueueEntryConnections: contentConnectionTasks.enqueueEntryConnections,
    enqueueUsCompany: usCompanyProjectionQueue.enqueueUsCompany,
    reconcile,
    runOnce
  };
}

function assertTransition(task, action, meta = {}) {
  const transition = transitionProjectionTask(task, action, meta);
  if (transition.ok === false) throw new Error(transition.error);
  return transition;
}

function defaultRetryPolicy(task = {}, _error, current = new Date()) {
  const attempts = Number(task.attempts || 0);
  const terminal = attempts >= 5;
  const delayMs = Math.min(30 * 60 * 1000, 15_000 * (2 ** Math.max(0, attempts - 1)));
  return {
    terminal,
    nextAttemptAt: terminal ? null : new Date(current.getTime() + delayMs).toISOString()
  };
}

module.exports = {
  createRelationProjectionWorkerService,
  defaultRetryPolicy
};
