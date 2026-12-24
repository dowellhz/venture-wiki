function createBatchIngestRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  batchIngestQueue,
  submitBatch,
  readBatchStatus,
  readRecentBatches
} = {}) {
  const submit = submitBatch || ((payload) => batchIngestQueue?.submitBatch(payload));
  const readStatus = readBatchStatus || ((batchId) => batchIngestQueue?.getBatchStatus(batchId));
  const readRecent = readRecentBatches || ((limit) => batchIngestQueue?.listRecentBatches(limit));
  async function handle(req, res, url) {
    if (req.method === "POST" && url.pathname === "/api/batch-ingest") {
      logApi(req.method, url.pathname);
      if (!submitBatch && !batchIngestQueue) return json(res, { ok: false, error: "批量导入队列未启用" }, 503);
      return json(res, await submit(await readBodyJson(req)));
    }
    if (req.method === "GET" && url.pathname === "/api/batch-ingest/status") {
      logApi(req.method, url.pathname);
      if (!readBatchStatus && !batchIngestQueue) return json(res, { ok: false, error: "批量导入队列未启用" }, 503);
      return json(res, await readStatus(url.searchParams.get("batchId")));
    }
    if (req.method === "GET" && url.pathname === "/api/batch-ingest/recent") {
      logApi(req.method, url.pathname);
      if (!readRecentBatches && !batchIngestQueue) return json(res, { ok: false, error: "批量导入队列未启用", batches: [] }, 503);
      return json(res, await readRecent(url.searchParams.get("limit")));
    }
    return false;
  }

  return { handle };
}

module.exports = { createBatchIngestRoutes };
