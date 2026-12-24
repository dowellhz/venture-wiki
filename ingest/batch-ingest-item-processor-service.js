const { createAuditRecorder } = require("../shared/service-decorators.js");

function createBatchIngestItemProcessor({
  queueStore,
  ingestService,
  entryVersionService = null,
  vectorCleanupService = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString(),
  itemTimeoutMs = 20 * 60 * 1000,
  maxAttempts = 2,
  onError = () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const activeControllers = new Map();

  async function processItem(item) {
    const controller = new AbortController();
    activeControllers.set(item.id, controller);
    const timeoutMs = normalizePositiveNumber(itemTimeoutMs, 20 * 60 * 1000);
    const attemptsLimit = Math.max(1, normalizePositiveNumber(maxAttempts, 2));
    let timedOut = false;
    let timeoutTimer = null;
    const progressEvents = Array.isArray(item.progressEvents) ? item.progressEvents : [];
    const context = {
      jobId: item.id,
      signal: controller.signal,
      reportProgress: (progress = {}) => {
        const event = normalizeProgressEvent(progress);
        progressEvents.push(event);
        updateItemProgress(item.id, event, progressEvents).catch(onError);
      }
    };
    try {
      const timeoutPromise = new Promise((_, reject) => {
        timeoutTimer = setTimeout(() => {
          timedOut = true;
          controller.abort();
          const error = new Error(`批量导入单条任务超过 ${Math.round(timeoutMs / 60000)} 分钟未完成，已超时`);
          error.name = "BatchIngestItemTimeout";
          reject(error);
        }, timeoutMs);
        if (timeoutTimer?.unref) timeoutTimer.unref();
      });
      const result = await Promise.race([
        ingestService.ingestMaterials(item.payload, context),
        timeoutPromise
      ]);
      if (!result?.ok) throw new Error(result?.error || "入库失败");
      const version = await entryVersionService?.recordBatchEntryVersion?.(result, item);
      await queueStore.markSucceeded(item.id, trimIngestResult(result));
      await audit.record("batch_ingest.item.succeeded", {
        actor: item.uploader || "批量导入",
        batchId: item.batchId,
        itemId: item.id,
        companyName: item.companyName,
        entryId: result.entryId || "",
        entryTitle: result.entryTitle || "",
        versionId: version?.id || "",
        versionNo: version?.versionNo || ""
      }).catch(() => {});
    } catch (error) {
      await handleItemFailure({ item, error, timedOut, attemptsLimit, controller });
    } finally {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      activeControllers.delete(item.id);
    }
  }

  async function handleItemFailure({ item, error, timedOut, attemptsLimit, controller }) {
    const reason = error?.message || String(error || "入库失败");
    if (timedOut) {
      const canRetry = item.attempts < attemptsLimit;
      await finishRetryableFailure(item, reason, canRetry, "批量导入超时，已重新排队");
      return;
    }
    if (isAbortError(error) || controller.signal.aborted) {
      await requeueItem(item, reason, "服务重启或停止中断，已重新排队");
      return;
    }
    if (isStaleStateWriteError(error)) {
      const canRetry = item.attempts < attemptsLimit;
      await finishRetryableFailure(item, reason, canRetry, "状态并发更新，已重新排队继续入库");
      return;
    }
    const classification = classifyBatchIngestError(error);
    if (classification.retryable && item.attempts < attemptsLimit) {
      await finishRetryableFailure(item, reason, true, classification.retryMessage);
      return;
    }
    await discardItem(item, reason);
  }

  async function finishRetryableFailure(item, reason, canRetry, retryMessage) {
    if (canRetry) {
      await requeueItem(item, reason, retryMessage);
      return;
    }
    await discardItem(item, reason);
  }

  async function discardItem(item, reason) {
    await queueStore.markDiscarded(item.id, reason);
    const vectorDelete = await cleanupDiscardedItemVectors(item);
    await audit.record("batch_ingest.item.discarded", {
      actor: item.uploader || "批量导入",
      batchId: item.batchId,
      itemId: item.id,
      companyName: item.companyName,
      reason,
      vectorDelete
    }).catch(() => {});
  }

  async function requeueItem(item, reason, message) {
    await queueStore.requeueItem(item.id, message);
    await audit.record("batch_ingest.item.requeued", {
      actor: item.uploader || "批量导入",
      batchId: item.batchId,
      itemId: item.id,
      companyName: item.companyName,
      reason
    }).catch(() => {});
  }

  async function updateItemProgress(itemId, event, progressEvents) {
    await queueStore.updateProgress(itemId, event, retainProgressEvents(progressEvents));
  }

  function normalizeProgressEvent(progress = {}) {
    return {
      stage: progress.stage || "",
      stageIndex: Number.isFinite(Number(progress.stageIndex)) ? Number(progress.stageIndex) : null,
      message: progress.message || "",
      detail: progress.detail || "",
      entryId: progress.entryId || "",
      entryTitle: progress.entryTitle || "",
      sourceId: progress.sourceId || "",
      field: progress.field || "",
      fieldKind: progress.fieldKind || "",
      status: progress.status || "",
      updatedAt: now()
    };
  }

  async function cleanupDiscardedItemVectors(item = {}) {
    return vectorCleanupService?.cleanupDiscardedItemVectors?.(item) || { skipped: true, reason: "cleanup-service-unavailable" };
  }

  function abortActive() {
    for (const controller of activeControllers.values()) controller.abort();
    activeControllers.clear();
  }

  return {
    processItem,
    abortActive
  };
}

function normalizePositiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function isStaleStateWriteError(error) {
  return /State changed during long-running task|refusing stale content overwrite/i.test(String(error?.message || error || ""));
}

function classifyBatchIngestError(error) {
  const message = String(error?.message || error || "");
  if (/State changed during long-running task|refusing stale content overwrite/i.test(message)) {
    return { retryable: true, retryMessage: "状态并发更新，已重新排队继续入库" };
  }
  if (/timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|socket hang up|fetch failed|network/i.test(message)) {
    return { retryable: true, retryMessage: "外部服务或网络临时异常，已重新排队" };
  }
  if (/\b(429|500|502|503|504)\b|rate limit|too many requests|bad gateway|service unavailable|gateway timeout/i.test(message)) {
    return { retryable: true, retryMessage: "远端服务临时异常，已重新排队" };
  }
  if (/不能为空|请输入|未找到正文|空白入库|解析出正文|invalid|validation|不支持的文件/i.test(message)) {
    return { retryable: false, retryMessage: "" };
  }
  return { retryable: false, retryMessage: "" };
}

function trimIngestResult(result = {}) {
  return {
    ok: Boolean(result.ok),
    entryId: result.entryId || "",
    entryTitle: result.entryTitle || "",
    companyName: result.companyName || result.entryTitle || "",
    autoApproved: Boolean(result.autoApproved),
    draftId: result.draftId || "",
    addedDrafts: Number(result.addedDrafts || 0)
  };
}

function retainProgressEvents(events) {
  return (Array.isArray(events) ? events : []).slice(-80);
}

function isAbortError(error) {
  return error?.name === "AbortError" || /aborted|abort|任务已终止|The operation was aborted/i.test(String(error?.message || error || ""));
}

module.exports = {
  createBatchIngestItemProcessor,
  classifyBatchIngestError,
  trimIngestResult,
  retainProgressEvents,
  isAbortError
};
