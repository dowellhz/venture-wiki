"use strict";
const { validateRerankerScores } = require("./rag-model-result-checkpoint.js");

const crypto = require("node:crypto");
const path = require("node:path");
const { runBudgetedRagCall } = require("./rag-model-budget-call.js");
const { Cache } = require("../shared/cache.js");
const { createRerankerProcessClient } = require("./reranker-process-client.js");
const { validateRerankerRuntime } = require("./reranker-runtime-validator.js");

function createRerankerService({
  readRuntimeEnv = () => "",
  appendAuditEvent = async () => {},
  python = readRuntimeEnv("RERANKER_PYTHON")
    || readRuntimeEnv("PYTHON_BIN")
    || path.join(__dirname, "..", ".venv/bin/python"),
  runner = readRuntimeEnv("RERANKER_RUNNER")
    || path.join(__dirname, "..", "scripts/bge-rerank.py"),
  model = readRuntimeEnv("RERANKER_MODEL") || "BAAI/bge-reranker-v2-m3",
  enabled = readRuntimeEnv("RERANKER_ENABLED") === "1"
    || readRuntimeEnv("BGE_RERANKER_ENABLED") === "1",
  execute = null,
  processClient = null,
  readLocalModelRevision = null,
  validateRuntime = validateRerankerRuntime,
  timeoutMs = readPositiveInt(readRuntimeEnv("RERANKER_TIMEOUT_MS"), 30000),
  cacheTtlMs = readPositiveInt(
    readRuntimeEnv("RERANKER_CACHE_TTL_MS"),
    30 * 24 * 60 * 60 * 1000
  ),
  cacheMaxEntries = readPositiveInt(
    readRuntimeEnv("RERANKER_CACHE_MAX_ENTRIES"),
    5000
  ),
  cache = null
} = {}) {
  const runtime = enabled && !execute && !processClient
    ? validateRuntime({ python, runner, searchPath: readRuntimeEnv("PATH") })
    : { ok: true, reason: "" };
  const activeEnabled = Boolean(enabled && runtime?.ok !== false);
  const scoreCache = cache || new Cache({
    name: "reranker-scores",
    ttlMs: cacheTtlMs,
    maxSize: cacheMaxEntries
  });
  const activeProcessClient = processClient || (activeEnabled && !execute
    ? createRerankerProcessClient({ python, runner, model })
    : null);
  let lastFailureReason = "";
  let processRevision;
  let localModelObserved = false;

  async function contentRevision(signal) {
    if (!activeEnabled) return null;
    if (!readLocalModelRevision && (execute || processClient)) return null;
    try {
      if (!readLocalModelRevision) throw new Error("Reranker model revision reader unavailable");
      const localPath = readLocalModelRevision.resolveModelPath
        ? await readLocalModelRevision.resolveModelPath(model, { signal })
        : (path.isAbsolute(model) || model.startsWith(".") ? model : null);
      if (localModelObserved && !localPath) throw new Error("Previously local reranker model path is unavailable");
      localModelObserved ||= Boolean(localPath);
      const roots = localPath ? [localPath, runner] : [runner];
      const revision = await readLocalModelRevision(roots, { signal });
      if (typeof revision !== "string" || !revision) throw new Error("Reranker model revision is empty");
      return revision;
    } catch (error) {
      signal?.throwIfAborted?.();
      throw Object.assign(error, { code: "LOCAL_MODEL_REVISION_UNAVAILABLE", modelBudgetBlocked: true });
    }
  }

  async function assertRevision(revision, signal) {
    if (await contentRevision(signal) !== revision) {
      throw Object.assign(new Error("Reranker content changed during execution or recovery"), {
        code: "LOCAL_MODEL_REVISION_CHANGED", modelBudgetBlocked: true
      });
    }
  }

  async function rerank(options = {}) {
    return (await rerankWithTrace(options)).items;
  }

  async function rerankWithTrace({
    query,
    items,
    textOf = (item) => item.text || item.content || "",
    signal,
    limit,
    timeoutMs: callTimeoutMs,
    context = {}
  } = {}) {
    signal ||= context.signal;
    signal?.throwIfAborted?.();
    const candidates = Array.isArray(items) ? items.filter(Boolean) : [];
    const resultLimit = normalizeLimit(limit, candidates.length);
    if (!activeEnabled) {
      return traced(candidates.slice(0, resultLimit), "disabled", candidates.length);
    }
    if (!query || candidates.length <= 1) {
      return traced(candidates.slice(0, resultLimit), "skipped", candidates.length);
    }

    const revision = await contentRevision(signal);
    if (processRevision !== revision) {
      if (processRevision !== undefined) activeProcessClient?.close?.();
      processRevision = revision;
    }
    const documents = candidates.map((item) => String(textOf(item) || ""));
    const keys = documents.map((document) => scoreCacheKey(JSON.stringify({ model, python, runner, revision }), query, document));
    const scores = new Array(documents.length);
    const missingIndexes = [];
    let cacheHits = 0;
    for (let index = 0; index < keys.length; index += 1) {
      const cached = scoreCache.get(keys[index]);
      if (cached === undefined) {
        missingIndexes.push(index);
      } else {
        scores[index] = Number(cached);
        cacheHits += 1;
      }
    }

    try {
      signal?.throwIfAborted?.();
      if (missingIndexes.length) {
        const missingDocuments = missingIndexes.map((index) => documents[index]);
        const freshScores = await runBudgetedRagCall({ context: { ...context, signal }, operation: "rag_rerank", model,
          input: { query, documents: missingDocuments, python, runner, revision },
          validate: scores => validateRerankerScores(scores, missingDocuments.length), run: async () => {
            const result = execute
              ? await executeScores({
                execute,
                python,
                runner,
                model,
                query,
                documents: missingDocuments,
                timeoutMs: readPositiveInt(callTimeoutMs, timeoutMs),
                signal
              })
              : await activeProcessClient.score({
                query,
                documents: missingDocuments,
                timeoutMs: readPositiveInt(callTimeoutMs, timeoutMs),
                signal
              });
            await assertRevision(revision, signal);
            return result;
          } });
        signal?.throwIfAborted?.();
        if (freshScores.length !== missingIndexes.length) {
          throw new Error("reranker response count mismatch");
        }
        for (let localIndex = 0; localIndex < missingIndexes.length; localIndex += 1) {
          const score = Number(freshScores[localIndex]);
          if (!Number.isFinite(score)) throw new Error("reranker returned a non-finite score");
          const globalIndex = missingIndexes[localIndex];
          scores[globalIndex] = score;
          scoreCache.set(keys[globalIndex], score);
        }
      }
      await assertRevision(revision, signal);
      lastFailureReason = "";
      const ranked = candidates
        .map((item, index) => ({ ...item, rerankScore: scores[index] }))
        .sort((left, right) => (
          Number(right.rerankScore || 0) - Number(left.rerankScore || 0)
        ))
        .slice(0, resultLimit);
      return {
        items: ranked,
        trace: {
          status: missingIndexes.length ? "live" : "cache",
          model,
          candidateCount: candidates.length,
          cacheHits,
          cacheMisses: missingIndexes.length
        }
      };
    } catch (error) {
      signal?.throwIfAborted?.();
      if (error.modelBudgetBlocked) throw error;
      if (context.ragStageState) context.ragStageState.incomplete = true;
      lastFailureReason = error.message || String(error);
      await safeAudit(appendAuditEvent, "rag.reranker.failure", {
        actor: "BGE Reranker",
        model,
        reason: lastFailureReason,
        degraded: true
      });
      return {
        items: candidates.slice(0, resultLimit),
        trace: {
          status: "failed",
          model,
          candidateCount: candidates.length,
          cacheHits,
          cacheMisses: missingIndexes.length,
          reason: lastFailureReason
        }
      };
    }
  }

  return {
    rerank,
    rerankWithTrace,
    resolveCheckpointIdentity: async ({ signal } = {}) => ({ enabled: activeEnabled, model, python, runner, timeoutMs,
      revision: await contentRevision(signal) }),
    isEnabled: () => activeEnabled,
    disabledReason: () => {
      if (!enabled) return "reranker disabled by configuration";
      return activeEnabled ? "" : runtime.reason || "reranker runtime is unavailable";
    },
    lastFailureReason: () => lastFailureReason,
    cacheStats: () => scoreCache.stats(),
    clearCache: () => scoreCache.clear(),
    close: () => activeProcessClient?.close?.()
  };
}

async function executeScores({
  execute,
  python,
  runner,
  model,
  query,
  documents,
  timeoutMs,
  signal
}) {
  const { stdout } = await execute(python, [runner, "--model", model], {
    input: JSON.stringify({ query, documents }),
    timeout: timeoutMs,
    maxBuffer: 20 * 1024 * 1024,
    signal
  });
  const payload = JSON.parse(String(stdout || "{}"));
  return Array.isArray(payload.scores) ? payload.scores : [];
}

function traced(items, status, candidateCount) {
  return {
    items,
    trace: {
      status,
      candidateCount,
      cacheHits: 0,
      cacheMisses: 0
    }
  };
}

function scoreCacheKey(model, query, document) {
  return crypto.createHash("sha256")
    .update(String(model || ""))
    .update("\0")
    .update(String(query || ""))
    .update("\0")
    .update(String(document || ""))
    .digest("hex");
}

function normalizeLimit(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function readPositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

async function safeAudit(appendAuditEvent, type, detail) {
  try {
    await appendAuditEvent(type, detail);
  } catch {}
}

module.exports = {
  createRerankerService,
  scoreCacheKey
};
