"use strict";

const { createHash } = require("node:crypto");
const { stableSerialize } = require("../../shared/derived-artifact-model.js");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { getEmbeddingConfig, getLocalEmbeddingConfig } = require("./embedding-config.js");
const { validateEmbeddingVectors } = require("../rag-model-result-checkpoint.js");
const { runBudgetedRagCall } = require("../rag-model-budget-call.js");
const { hashEmbedding } = require("./vector-math.js");

const execFileAsync = promisify(execFile);

function createEmbeddingProvider({ ragConfig = {}, audit, fetchImpl = globalThis.fetch,
  readLocalModelRevision = null, executeLocalEmbedding = embedTextsWithLocalRunner,
  readRuntimeEnv, readEmbeddingConfig = () => getEmbeddingConfig(readRuntimeEnv),
  readLocalEmbeddingConfig = () => getLocalEmbeddingConfig(readRuntimeEnv) } = {}) {
  let localEmbeddingDisabledReason = "";
  let externalEmbeddingDisabledReason = "";

  async function embedTexts(texts, options = {}) {
    return (await embedTextsWithIdentity(texts, options)).vectors;
  }

  async function embedTextsWithIdentity(texts, options = {}) {
    options.signal?.throwIfAborted?.();
    const localEmbeddingConfig = readLocalEmbeddingConfig();
    if (localEmbeddingConfig.enabled && !localEmbeddingDisabledReason) {
      try {
        const revision = await localRevision(localEmbeddingConfig, options);
        const vectors = await runBudgetedRagCall({ context: options, operation: "rag_local_embedding", model: localEmbeddingConfig.modelPath,
          input: { texts, python: localEmbeddingConfig.python, runner: localEmbeddingConfig.runner, revision },
          validate: value => validateEmbeddingVectors(value, texts.length),
          run: async () => {
            const result = await executeLocalEmbedding(texts, localEmbeddingConfig, options);
            if (await localRevision(localEmbeddingConfig, options) !== revision) {
              throw Object.assign(new Error("Local embedding model changed during execution"), { modelBudgetBlocked: true });
            }
            return result;
          } });
        options.signal?.throwIfAborted?.();
        if (await localRevision(localEmbeddingConfig, options) !== revision) {
          throw Object.assign(new Error("Local embedding model changed during recovery"), { modelBudgetBlocked: true });
        }
        return { vectors, identity: { provider: "local-qwen-mlx", model: localEmbeddingConfig.modelPath, dimensions: null, revision } };
      } catch (error) {
        options.signal?.throwIfAborted?.();
        if (error.modelBudgetBlocked) throw error;
        localEmbeddingDisabledReason = error.message || "local embedding unavailable";
        await audit?.record?.("rag.embedding.fallback", {
          actor: "RAG",
          provider: "local-qwen-mlx",
          reason: `${localEmbeddingDisabledReason}; disabled for current server process`
        });
      }
    }
    const embeddingConfig = readEmbeddingConfig();
    if (embeddingConfig.enabled && fetchImpl && !externalEmbeddingDisabledReason && !options.externalEmbeddingDisabled) {
      try {
        const vectors = await runBudgetedRagCall({ context: options, operation: "rag_embedding", model: embeddingConfig.model,
          input: { texts, endpoint: embeddingConfig.endpoint, payloadExtras: embeddingConfig.payloadExtras },
          validate: value => validateEmbeddingVectors(value, texts.length),
          run: () => embedTextsWithOpenAICompatible(texts, embeddingConfig, options, fetchImpl) });
        options.signal?.throwIfAborted?.();
        return { vectors, identity: externalIdentity(embeddingConfig) };
      } catch (error) {
        options.signal?.throwIfAborted?.();
        if (error.modelBudgetBlocked) throw error;
        externalEmbeddingDisabledReason = error.message || "external embedding unavailable";
        await audit?.record?.("rag.embedding.fallback", {
          actor: "RAG",
          provider: embeddingConfig.provider,
          reason: `${externalEmbeddingDisabledReason}; disabled for current server process`
        });
      }
    }
    return { vectors: texts.map((text) => hashEmbedding(text, ragConfig.embeddingDimensions || 256)),
      identity: { provider: "local-hash", model: "sha256-hash", dimensions: Number(ragConfig.embeddingDimensions || 256) } };
  }

  function resolveProviderName() {
    return baseEmbeddingIdentity().provider;
  }

  function baseEmbeddingIdentity() {
    const localEmbeddingConfig = readLocalEmbeddingConfig();
    if (localEmbeddingConfig.enabled && !localEmbeddingDisabledReason) {
      return {
        provider: "local-qwen-mlx",
        model: localEmbeddingConfig.modelPath,
        dimensions: null
      };
    }
    const embeddingConfig = readEmbeddingConfig();
    if (embeddingConfig.enabled && !externalEmbeddingDisabledReason) {
      return {
        provider: embeddingConfig.provider,
        model: embeddingConfig.model,
        dimensions: null
      };
    }
    return {
      provider: "local-hash",
      model: "sha256-hash",
      dimensions: Number(ragConfig.embeddingDimensions || 256)
    };
  }

  function externalIdentity(config) {
    return { provider: config.provider, model: config.model, dimensions: null,
      revision: createHash("sha256").update(stableSerialize({ endpoint: config.endpoint, payloadExtras: config.payloadExtras })).digest("hex") };
  }

  async function resolveEmbeddingIdentity(options = {}) {
    const local = readLocalEmbeddingConfig();
    if (local.enabled && !localEmbeddingDisabledReason) return {
      provider: "local-qwen-mlx", model: local.modelPath, dimensions: null, revision: await localRevision(local, options)
    };
    const external = readEmbeddingConfig();
    if (external.enabled && !externalEmbeddingDisabledReason && !options.externalEmbeddingDisabled) return externalIdentity(external);
    return { provider: "local-hash", model: "sha256-hash", dimensions: Number(ragConfig.embeddingDimensions || 256) };
  }

  async function localRevision(config, options) {
    try {
      if (!readLocalModelRevision) throw new Error("Local embedding model revision reader unavailable");
      const revision = await readLocalModelRevision([config.modelPath, config.runner], options);
      if (typeof revision !== "string" || !revision) throw new Error("Local embedding model revision is empty");
      return revision;
    } catch (error) {
      options.signal?.throwIfAborted?.();
      throw Object.assign(error, { code: "LOCAL_MODEL_REVISION_UNAVAILABLE", modelBudgetBlocked: true });
    }
  }

  async function resolveCheckpointIdentity(options = {}) {
    const local = readLocalEmbeddingConfig();
    const external = readEmbeddingConfig();
    return {
      local: { enabled: Boolean(local.enabled && !localEmbeddingDisabledReason),
        python: local.python, runner: local.runner, model: local.modelPath,
        revision: local.enabled && !localEmbeddingDisabledReason ? await localRevision(local, options) : null },
      external: { enabled: Boolean(external.enabled && fetchImpl && !externalEmbeddingDisabledReason && !options.externalEmbeddingDisabled),
        provider: external.provider, endpoint: external.endpoint, model: external.model, payloadExtras: external.payloadExtras },
      hashDimensions: ragConfig.embeddingDimensions || 256
    };
  }

  return { embedTexts, embedTextsWithIdentity, resolveEmbeddingIdentity, resolveCheckpointIdentity, resolveProviderName };
}

async function embedTextsWithLocalRunner(texts, config, options = {}) {
  const { stdout } = await execFileAsync(config.python, [
    config.runner,
    "--model",
    config.modelPath
  ], {
    input: JSON.stringify({ input: texts }),
    timeout: config.timeoutMs ?? 20000,
    maxBuffer: 100 * 1024 * 1024,
    signal: options.signal
  });
  const payload = JSON.parse(String(stdout || "{}"));
  const embeddings = (payload.data || [])
    .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
    .map((item) => item.embedding)
    .filter((embedding) => Array.isArray(embedding));
  if (embeddings.length !== texts.length) throw new Error("Local embedding response count mismatch");
  return embeddings;
}

async function embedTextsWithOpenAICompatible(texts, embeddingConfig, options = {}, fetchImpl = globalThis.fetch) {
  const timeoutMs = embeddingConfig.timeoutMs ?? 8000;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();
  if (options.signal?.aborted) controller.abort();
  else options.signal?.addEventListener("abort", abort, { once: true });
  let response, payload;
  try {
    response = await fetchImpl(embeddingConfig.endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${embeddingConfig.apiKey}`
      },
      body: JSON.stringify({
        model: embeddingConfig.model,
        input: texts,
        ...embeddingConfig.payloadExtras
      })
    });
    if (!response.ok) throw new Error(`Embedding HTTP ${response.status}`);
    payload = await response.json();
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", abort);
  }
  const embeddings = (payload.data || [])
    .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
    .map((item) => item.embedding)
    .filter((embedding) => Array.isArray(embedding));
  if (embeddings.length !== texts.length) throw new Error("Embedding response count mismatch");
  return embeddings;
}

module.exports = {
  createEmbeddingProvider,
  embedTextsWithLocalRunner,
  embedTextsWithOpenAICompatible
};
