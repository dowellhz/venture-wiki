"use strict";

function createWeeklyFinancingResearchTraceService({
  storage,
  filePath,
  now = () => new Date().toISOString(),
  runId = createRunId()
} = {}) {
  if (!storage?.readJson || !storage?.writeJson) throw new Error("研究轨迹存储不可用");
  if (!String(filePath || "").trim()) throw new Error("研究轨迹文件路径不能为空");
  let writeQueue = Promise.resolve();

  function record(stage, details = {}) {
    writeQueue = writeQueue.then(async () => {
      const timestamp = now();
      const trace = normalizeTrace(await storage.readJson(filePath, null));
      let run = trace.runs.find((item) => item.id === runId);
      if (!run) {
        run = { id: runId, startedAt: timestamp, completedAt: "", stages: [] };
        trace.runs.push(run);
      }
      const previousAt = run.stages.at(-1)?.at || run.startedAt;
      run.stages.push({
        sequence: run.stages.length + 1,
        stage: String(stage || "unknown").trim() || "unknown",
        at: timestamp,
        elapsedMsFromPrevious: elapsedMs(previousAt, timestamp),
        elapsedMsFromStart: elapsedMs(run.startedAt, timestamp),
        details: sanitizeDetails(details)
      });
      if (["research.decided", "research.failed"].includes(stage)) run.completedAt = timestamp;
      trace.runs = trace.runs.slice(-20);
      trace.updatedAt = timestamp;
      await storage.writeJson(filePath, trace);
    });
    return writeQueue;
  }

  return {
    runId,
    record,
    flush: () => writeQueue
  };
}

function normalizeTrace(value) {
  return {
    version: 1,
    updatedAt: String(value?.updatedAt || ""),
    runs: Array.isArray(value?.runs) ? value.runs : []
  };
}

function sanitizeDetails(value, depth = 0) {
  if (depth > 5) return "[truncated]";
  if (value === null || value === undefined) return value ?? null;
  if (["string", "number", "boolean"].includes(typeof value)) {
    return typeof value === "string" ? value.slice(0, 2000) : value;
  }
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitizeDetails(item, depth + 1));
  if (typeof value !== "object") return String(value).slice(0, 2000);
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/(prompt|api.?key|token|authorization|cookie)/i.test(key))
    .slice(0, 80)
    .map(([key, item]) => [key, sanitizeDetails(item, depth + 1)]));
}

function createRunId() {
  return `weekly_research_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function elapsedMs(from, to) {
  const start = Date.parse(String(from || ""));
  const end = Date.parse(String(to || ""));
  return Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : null;
}

module.exports = { createWeeklyFinancingResearchTraceService };
