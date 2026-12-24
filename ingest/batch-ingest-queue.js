const { Result } = require("../shared/result.js");
const { buildCompanyIngestPayload } = require("./ingest-job-protocol.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  collectDiscardedItemSourceIds,
  collectLinkedSourceIds
} = require("./batch-ingest-vector-cleanup-service.js");
const {
  createBatchIngestItemProcessor,
  classifyBatchIngestError
} = require("./batch-ingest-item-processor-service.js");

function createBatchIngestQueue({
  batchIngestQueueStore,
  entryVersionService = null,
  vectorCleanupService = null,
  ingestService,
  appendAuditEvent = async () => {},
  id,
  now = () => new Date().toISOString(),
  pollIntervalMs = 2000,
  itemTimeoutMs = 20 * 60 * 1000,
  maxAttempts = 2
}) {
  const audit = createAuditRecorder(appendAuditEvent);
  let running = false;
  let processing = false;
  let timer = null;
  const queueStore = batchIngestQueueStore || null;
  const itemProcessor = createBatchIngestItemProcessor({
    queueStore,
    ingestService,
    entryVersionService,
    vectorCleanupService,
    appendAuditEvent,
    now,
    itemTimeoutMs,
    maxAttempts,
    onError: reportQueueError
  });

  async function start() {
    if (running) return;
    running = true;
    if (!isEnabled()) return;
    await resetInterruptedItems();
    timer = setInterval(() => {
      processNext().catch((error) => reportQueueError(error));
    }, pollIntervalMs);
    processNext().catch((error) => reportQueueError(error));
  }

  async function stop() {
    running = false;
    if (timer) clearInterval(timer);
    timer = null;
    itemProcessor.abortActive();
  }

  async function submitBatch(payload = {}) {
    if (!isEnabled()) return Result.fail("批量导入队列需要启用 Postgres。请先配置 DATABASE_URL。");
    const companyNames = normalizeCompanyNames(payload.companyNames || payload.names || []);
    if (!companyNames.length) return Result.fail("请输入至少一个公司名称。");
    const batchId = String(payload.batchId || id("batch_ingest")).trim();
    const uploader = String(payload.uploader || "未知员工").trim() || "未知员工";
    const channel = String(payload.channel || "网页上传").trim() || "网页上传";
    const createdAt = now();
    const rows = [];
    for (const companyName of companyNames) {
      const itemId = id("batch_ingest_item");
      const itemPayload = buildCompanyIngestPayload({
        jobId: itemId,
        background: false,
        uploader,
        channel,
        companyName,
        sourceType: channel === "互联网抓取" ? "互联网检索资料" : "批量导入",
        materials: []
      }, { origin: "batch" });
      await queueStore.insertItem({
        id: itemId,
        batchId,
        companyName,
        uploader,
        channel,
        payload: itemPayload,
        createdAt
      });
      rows.push({
        id: itemId,
        batchId,
        companyName,
        status: "pending",
        uploader,
        channel,
        createdAt
      });
    }
    await audit.record("batch_ingest.submitted", {
      actor: uploader,
      batchId,
      count: rows.length,
      companies: companyNames
    }).catch(() => {});
    processNext().catch((error) => reportQueueError(error));
    return { ok: true, batchId, count: rows.length, items: rows };
  }

  async function getBatchStatus(batchId) {
    if (!isEnabled()) return Result.fail("批量导入队列未启用");
    const cleanBatchId = String(batchId || "").trim();
    if (!cleanBatchId) return Result.fail("batchId 不能为空");
    const items = await queueStore.listBatchItems(cleanBatchId);
    return {
      ok: true,
      batchId: cleanBatchId,
      status: summarizeBatchStatus(items),
      metrics: summarizeItems(items),
      queue: await getQueueOverview(cleanBatchId),
      items
    };
  }

  async function getQueueOverview(batchId = "") {
    if (!isEnabled()) return { pending: 0, running: 0, current: null, batchPendingAhead: 0 };
    return queueStore.getQueueOverview(batchId);
  }

  async function listRecentBatches(limit = 10) {
    if (!isEnabled()) return Result.fail("批量导入队列未启用", { batches: [] });
    return {
      ok: true,
      batches: await queueStore.listRecentBatches(limit)
    };
  }

  async function resetInterruptedItems() {
    await queueStore.resetInterruptedItems();
  }

  async function processNext() {
    if (!running || processing || !isEnabled()) return;
    processing = true;
    try {
      while (running) {
        const item = await claimNextItem();
        if (!item) break;
        await itemProcessor.processItem(item);
      }
    } finally {
      processing = false;
    }
  }

  async function claimNextItem() {
    return queueStore.claimNextItem();
  }

  function reportQueueError(error) {
    audit.record("batch_ingest.queue.failure", {
      actor: "批量导入队列",
      reason: error?.message || String(error || "")
    }).catch(() => {});
  }

  function isEnabled() {
    return Boolean(queueStore?.isEnabled?.());
  }

  return {
    start,
    stop,
    submitBatch,
    getBatchStatus,
    listRecentBatches,
    getQueueOverview,
    resetInterruptedItems,
    processNext,
    isEnabled
  };
}

function normalizeCompanyNames(values) {
  const raw = Array.isArray(values) ? values : String(values || "").split(/[\n,，、;；]+/);
  return Array.from(new Set(raw.map((name) => String(name || "").trim()).filter(Boolean)));
}

function summarizeBatchStatus(items) {
  if (!items.length) return "missing";
  if (items.some((item) => item.status === "pending" || item.status === "running")) return "running";
  if (items.every((item) => item.status === "succeeded")) return "succeeded";
  if (items.some((item) => item.status === "succeeded")) return "completed_with_errors";
  return "failed";
}

function summarizeItems(items) {
  const metrics = { total: items.length, pending: 0, running: 0, succeeded: 0, failed: 0 };
  for (const item of items) {
    if (item.status === "pending") metrics.pending += 1;
    else if (item.status === "running") metrics.running += 1;
    else if (item.status === "succeeded") metrics.succeeded += 1;
    else if (item.status === "failed" || item.status === "discarded") metrics.failed += 1;
  }
  return metrics;
}

module.exports = {
  createBatchIngestQueue,
  classifyBatchIngestError,
  collectDiscardedItemSourceIds,
  collectLinkedSourceIds,
  normalizeCompanyNames,
  summarizeBatchStatus,
  summarizeItems
};
