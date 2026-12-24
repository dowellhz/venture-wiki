"use strict";

const { Result } = require("../shared/result.js");
const {
  SOURCE,
  adaptJobRun,
  adaptJobRuns,
  adaptLintRuns,
  adaptRadarRuns,
  adaptRelationRuns,
  buildRadarCompanyByJobId
} = require("./operation-run-adapters.js");
const {
  adaptUsCompanyRadarRuns
} = require("./operation-run-us-radar-adapter.js");
const {
  adaptBatchIngestRuns
} = require("./operation-run-batch-ingest-adapter.js");

const ALL_SOURCES = Object.freeze(Object.values(SOURCE));

function createOperationRunProjectionService({
  readJobStatus = null,
  readLintStatus = null,
  readRadarStatus = null,
  readUsCompanyRadarRuns = null,
  readBatchIngestStatus = null,
  readRelationTasks = null,
  sourceCache = null,
  now = () => new Date()
} = {}) {
  const readers = {
    [SOURCE.JOB]: async (limit) => readJobStatus?.({ limit }),
    [SOURCE.WIKI_LINT]: async (limit) => readLintStatus?.({
      findingsLimit: 1,
      executionsLimit: 1,
      runsLimit: limit
    }),
    [SOURCE.FINANCING_RADAR]: async (limit) => readRadarStatus?.({
      candidateLimit: Math.max(100, limit),
      runLimit: limit
    }),
    [SOURCE.US_COMPANY_RADAR]: async (limit) => readUsCompanyRadarRuns?.(limit),
    [SOURCE.BATCH_INGEST]: async (limit) => readBatchIngestStatus?.(limit),
    [SOURCE.CONTENT_RELATION]: async (limit) => readRelationTasks?.({ limit })
  };

  async function listRuns(options = {}) {
    const limit = normalizeLimit(options.limit, 80, 200);
    const sources = normalizeSources(options.sources);
    const results = await Promise.all(sources.map((source) => readSource(source, limit)));
    const payloads = Object.fromEntries(results.filter((item) => item.ok).map((item) => [item.source, item.value]));
    const radarCompanyByJobId = buildRadarCompanyByJobId(payloads[SOURCE.FINANCING_RADAR] || {});
    const runs = results.flatMap((item) => {
      if (!item.ok) return [];
      return adaptSource(item.source, item.value, { radarCompanyByJobId });
    });
    const filtered = filterRuns(runs, options);
    const selected = sortRuns(filtered)
      .slice(0, limit)
      .map((run) => filterRunCommands(run, options.allowCommands === true));
    return Result.ok({
      generatedAt: dateIso(now()),
      runs: selected,
      summary: summarizeRuns(filtered),
      warnings: results
        .filter((item) => !item.ok)
        .map((item) => ({ source: item.source, error: item.error }))
    });
  }

  async function getRun(id, options = {}) {
    const parsed = parseOperationRunId(id);
    if (!parsed || !normalizeSources(options.sources).includes(parsed.source)) {
      return Result.fail("运行记录不存在或无权访问", { statusCode: 404 });
    }
    if (parsed.source === SOURCE.JOB && typeof readJobStatus === "function") {
      try {
        const job = await readJobStatus({ jobId: parsed.nativeId });
        if (!job?.ok || job.status === "missing") {
          return Result.fail(job?.error || "运行记录不存在", { statusCode: 404 });
        }
        return Result.ok({
          run: filterRunCommands(adaptJobRun(job), options.allowCommands === true)
        });
      } catch (error) {
        return Result.fail(error, { statusCode: 503, source: parsed.source });
      }
    }
    const result = await readSource(parsed.source, 200);
    if (!result.ok) return Result.fail(result.error, { statusCode: 503, source: parsed.source });
    const run = adaptSource(parsed.source, result.value)
      .find((item) => item.nativeId === parsed.nativeId);
    return run
      ? Result.ok({ run: filterRunCommands(run, options.allowCommands === true) })
      : Result.fail("运行记录不存在或已超出保留窗口", { statusCode: 404 });
  }

  async function readSource(source, limit) {
    if (!sourceCache?.get || !sourceCache?.set) return readSourceUncached(source, limit);
    const cacheKey = `${source}:${limit}`;
    const cached = sourceCache.get(cacheKey);
    if (cached) return cached;
    const pending = readSourceUncached(source, limit);
    sourceCache.set(cacheKey, pending);
    return pending;
  }

  async function readSourceUncached(source, limit) {
    const reader = readers[source];
    if (typeof reader !== "function") return { ok: false, source, error: "运行来源未配置" };
    try {
      const value = await reader(limit);
      if (value === undefined || value === null) {
        return { ok: false, source, error: "运行来源不可用" };
      }
      if (value.ok === false) return { ok: false, source, error: value.error || "运行来源读取失败" };
      return { ok: true, source, value };
    } catch (error) {
      return { ok: false, source, error: error?.message || String(error) };
    }
  }

  function invalidate() {
    sourceCache?.clear?.();
  }

  return { getRun, invalidate, listRuns };
}

function adaptSource(source, value, context = {}) {
  if (source === SOURCE.JOB) return adaptJobRuns(value, context);
  if (source === SOURCE.WIKI_LINT) return adaptLintRuns(value);
  if (source === SOURCE.FINANCING_RADAR) return adaptRadarRuns(value);
  if (source === SOURCE.US_COMPANY_RADAR) return adaptUsCompanyRadarRuns(value);
  if (source === SOURCE.BATCH_INGEST) return adaptBatchIngestRuns(value);
  if (source === SOURCE.CONTENT_RELATION) {
    return adaptRelationRuns(Array.isArray(value) ? value : value.tasks);
  }
  return [];
}

function filterRuns(runs, options = {}) {
  const state = String(options.state || options.status || "").trim();
  const outcome = String(options.outcome || "").trim();
  return runs.filter((run) => (
    (!state || run.state === state || run.outcome === state)
    && (!outcome || run.outcome === outcome)
  ));
}

function sortRuns(runs = []) {
  const activeOrder = { running: 0, queued: 1 };
  return [...runs].sort((left, right) => {
    const leftActive = activeOrder[left.state] ?? 2;
    const rightActive = activeOrder[right.state] ?? 2;
    if (leftActive !== rightActive) return leftActive - rightActive;
    return timestamp(right) - timestamp(left) || left.id.localeCompare(right.id);
  });
}

function filterRunCommands(run = {}, allowCommands = false) {
  if (allowCommands) return run;
  return {
    ...run,
    actions: (Array.isArray(run.actions) ? run.actions : [])
      .filter((action) => action.type !== "cancel_job")
  };
}

function summarizeRuns(runs = []) {
  const summary = {
    total: runs.length,
    queued: 0,
    running: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    blocking: 0,
    bySource: {}
  };
  for (const run of runs) {
    if (Object.prototype.hasOwnProperty.call(summary, run.state)) summary[run.state] += 1;
    if (run.blocking) summary.blocking += 1;
    summary.bySource[run.source] = (summary.bySource[run.source] || 0) + 1;
  }
  return summary;
}

function parseOperationRunId(value) {
  const id = String(value || "");
  const separator = id.indexOf(":");
  if (separator <= 0) return null;
  const source = id.slice(0, separator);
  const nativeId = id.slice(separator + 1);
  return ALL_SOURCES.includes(source) && nativeId ? { source, nativeId } : null;
}

function normalizeSources(values) {
  if (!Array.isArray(values)) return [...ALL_SOURCES];
  return Array.from(new Set(values.filter((source) => ALL_SOURCES.includes(source))));
}

function normalizeLimit(value, fallback, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.max(1, Math.min(max, Math.floor(number)));
}

function timestamp(run = {}) {
  const value = Date.parse(run.updatedAt || run.finishedAt || run.startedAt || "");
  return Number.isFinite(value) ? value : 0;
}

function dateIso(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

module.exports = {
  ALL_SOURCES,
  createOperationRunProjectionService,
  parseOperationRunId,
  sortRuns,
  summarizeRuns
};
