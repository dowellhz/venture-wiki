"use strict";

const { existsSync } = require("node:fs");
const { homedir } = require("node:os");
const path = require("node:path");

function getEmbeddingConfig(readRuntimeEnv = () => "") {
  const baseUrl = readRuntimeEnv("EMBEDDING_BASE_URL")
    || readRuntimeEnv("QWEN_EMBEDDING_BASE_URL")
    || readRuntimeEnv("SILICONFLOW_EMBEDDING_BASE_URL")
    || readRuntimeEnv("SILICONFLOW_BASE_URL")
    || "";
  const endpoint = readRuntimeEnv("EMBEDDING_ENDPOINT")
    || readRuntimeEnv("SILICONFLOW_EMBEDDING_ENDPOINT")
    || buildEmbeddingEndpoint(baseUrl);
  const provider = readRuntimeEnv("EMBEDDING_PROVIDER")
    || (String(endpoint).includes("siliconflow") ? "siliconflow" : "openai-compatible");
  const encodingFormat = readRuntimeEnv("EMBEDDING_ENCODING_FORMAT")
    || (provider === "siliconflow" ? "float" : "");
  return {
    provider,
    timeoutMs: Number(readRuntimeEnv("EMBEDDING_TIMEOUT_MS") || 8000),
    endpoint,
    apiKey: readRuntimeEnv("EMBEDDING_API_KEY")
      || readRuntimeEnv("SILICONFLOW_API_KEY")
      || readRuntimeEnv("QWEN_API_KEY")
      || readRuntimeEnv("DASHSCOPE_API_KEY")
      || "",
    model: readRuntimeEnv("EMBEDDING_MODEL")
      || readRuntimeEnv("SILICONFLOW_EMBEDDING_MODEL")
      || readRuntimeEnv("QWEN_EMBEDDING_MODEL")
      || "text-embedding-v4",
    payloadExtras: {
      ...(encodingFormat ? { encoding_format: encodingFormat } : {})
    },
    get enabled() {
      return Boolean(this.endpoint && this.apiKey && this.model);
    }
  };
}

function buildEmbeddingEndpoint(baseUrl) {
  const value = String(baseUrl || "").replace(/\/$/, "");
  if (!value) return "";
  if (/\/embeddings$/i.test(value)) return value;
  return `${value}/embeddings`;
}

function getLocalEmbeddingConfig(readRuntimeEnv = () => "") {
  const defaultRuntimeRoot = path.join(homedir(), ".local/share/leafreader/local-llm/qwen3-0.6b-mlx-runtime");
  const defaultPython = path.join(defaultRuntimeRoot, ".venv/bin/python");
  const defaultModelPath = path.join(homedir(), ".omlx/models/kerncore/Qwen3-Embedding-0.6B-MXL-4bit");
  const config = {
    timeoutMs: Number(readRuntimeEnv("LOCAL_EMBEDDING_TIMEOUT_MS") || 20000),
    python: readRuntimeEnv("LOCAL_EMBEDDING_PYTHON") || defaultPython,
    runner: readRuntimeEnv("LOCAL_EMBEDDING_RUNNER") || path.join(__dirname, "..", "..", "scripts/qwen-mlx-embedding.py"),
    modelPath: readRuntimeEnv("LOCAL_EMBEDDING_MODEL")
      || readRuntimeEnv("QWEN_LOCAL_EMBEDDING_MODEL")
      || defaultModelPath,
    disabled: readRuntimeEnv("LOCAL_EMBEDDING_DISABLED") === "1",
    force: readRuntimeEnv("LOCAL_EMBEDDING_FORCE") === "1"
  };
  return {
    ...config,
    get enabled() {
      if (this.disabled) return false;
      if (this.force) return Boolean(this.python && this.runner && this.modelPath);
      return Boolean(this.python && this.runner && this.modelPath)
        && existsSync(this.python)
        && existsSync(this.runner)
        && existsSync(this.modelPath);
    }
  };
}

module.exports = {
  buildEmbeddingEndpoint,
  getEmbeddingConfig,
  getLocalEmbeddingConfig
};
