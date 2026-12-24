"use strict";

const { recordTokenUsage } = require("../../shared/token-usage-service.js");

function createOpenDeepResearchTokenUsageRecorder({
  getModelConfig = null,
  modelRole = "main",
  appendAuditEvent = async () => {},
  recordUsage = recordTokenUsage
} = {}) {
  return async function recordResearchUsage(result, { usageDomain, usageOperation } = {}) {
    const usage = result?.completion || {};
    if (!Number(usage.inputTokens || 0) && !Number(usage.outputTokens || 0)) return null;
    const modelConfig = typeof getModelConfig === "function" ? getModelConfig(null, modelRole) || {} : {};
    return recordUsage(appendAuditEvent, {
      provider: modelConfig.providerId || modelConfig.provider || "open-deep-research",
      model: modelConfig.model || "open-deep-research",
      domain: usageDomain || "行业研究",
      operation: usageOperation || "open_deep_research",
      usage,
      meta: {
        engine: "open-deep-research",
        threadId: result.threadId || "",
        runId: result.runId || ""
      }
    });
  };
}

module.exports = { createOpenDeepResearchTokenUsageRecorder };
