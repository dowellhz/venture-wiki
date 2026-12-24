"use strict";

const { buildModelRunConfig, mergeRunConfig } = require("./model-run-config.js");

function buildRunPayload({
  assistantId,
  content,
  input,
  config,
  readRuntimeEnv,
  getModelConfig,
  modelRole,
  durability
}) {
  const runPayload = {
    assistant_id: assistantId,
    on_disconnect: "continue",
    stream_mode: ["updates", "values"],
    stream_subgraphs: true,
    stream_resumable: true,
    durability: normalizeDurability(durability),
    input: input || {
      messages: [{ role: "user", content }]
    }
  };
  const modelRunConfig = buildModelRunConfig(getModelConfig, modelRole, readRuntimeEnv);
  const mergedConfig = mergeRunConfig(modelRunConfig, config);
  if (mergedConfig) runPayload.config = mergedConfig;
  return runPayload;
}

function normalizeDurability(value) {
  const durability = String(value || "").trim().toLowerCase();
  return ["sync", "async", "exit"].includes(durability) ? durability : "sync";
}

module.exports = {
  buildRunPayload,
  normalizeDurability
};
