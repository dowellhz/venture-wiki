"use strict";

const { modelServiceFailure } = require("../shared/radar-service-recovery.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { executeModelRequest } = require("../ai/public.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");
const {
  buildUsCompanyRadarCandidateMessages,
  normalizeUsCompanyRadarCandidateResult
} = require("./ai/radar-normalizer.js");

function createProfileRadarNormalizerAiService({
  getModelConfig,
  appendAuditEvent,
  signalWithTimeout,
  isAbortError,
  modelRequestUrl,
  parseJsonObject,
  fetchImpl = (...args) => fetch(...args),
  readRuntimeEnv = () => "",
  recordUsage = recordTokenUsage
}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function normalizeUsCompanyRadarCandidate(candidate = {}, pages = [], context = {}) {
    const config = getModelConfig();
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    const candidateHint = candidate.nameEn || candidate.companyName || candidate.sourceTitle || candidate.sourceUrl || "";
    if ((!apiKey && config.requiresApiKey !== false) || !candidateHint) return null;
    try {
      const messages = buildUsCompanyRadarCandidateMessages(candidate, pages);
      const auditMeta = { candidateId: candidate.id || "", companyName: candidate.nameEn || "" };
      const result = await executeModelRequest({
        config,
        apiKey,
        label: "US 雷达候选整理",
        operation: "us_company_radar_normalize",
        messages,
        temperature: 0,
        responseFormat: { type: "json_object" },
        timeoutMs: Number(context.modelTimeoutMs || readRuntimeEnv("DEEPSEEK_US_RADAR_NORMALIZE_TIMEOUT_MS") || 90000),
        maxAttempts: context.modelMaxAttempts,
        context,
        signalWithTimeout,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage,
        readRuntimeEnv,
        auditMeta,
        usage: { type: "US 雷达", meta: auditMeta },
        httpErrorLabel: "DeepSeek US radar normalize",
        parseResponse: (body) => normalizeUsCompanyRadarCandidateResult(
          parseJsonObject(body.choices?.[0]?.message?.content || "{}")
        )
      });
      return result.value;
    } catch (error) {
      if (context.signal?.aborted || isAbortError?.(error)) throw error;
      await audit.record("us_company.radar.ai_normalize.failed", {
        actor: "US radar",
        candidateId: candidate.id || "",
        companyName: candidate.nameEn || "",
        reason: error.message || String(error)
      }).catch(() => {});
      if (context.deferServiceFailures && modelServiceFailure(error)) throw error;
      return null;
    }
  }

  return { normalizeUsCompanyRadarCandidate };
}

module.exports = {
  createProfileRadarNormalizerAiService
};
