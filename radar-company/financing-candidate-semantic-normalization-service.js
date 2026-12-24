"use strict";

const { modelServiceFailure } = require("../shared/radar-service-recovery.js");
const { semanticCallPolicy } = require("./semantic-service-recovery.js");
const { Result, resultFailureMetadata } = require("../shared/result.js");
const { isCandidateModelBudgetFailure } = require("./financing-candidate-budget-wait-policy.js");
const { observeModelCall, recordModelCallWarnings } = require("../shared/model-call-observation.js");
const { applyFinancingCandidateContract } = require("./financing-candidate-contract.js");
const { applyRadarCompanyNameNormalization } = require("./radar-company-name-normalizer.js");
const {
  applyAiCandidateSemanticNormalization,
  prepareCandidateForSemanticNormalization
} = require("./financing-candidate-semantic-normalizer.js");
const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");

function createFinancingCandidateSemanticNormalizationService({
  callSemanticModel,
  deferBatchNormalization = false,
  isConfigured: configured = defaultIsConfigured,
  recordAudit = async () => {}
} = {}) {
  async function normalizeCandidates(candidates = [], config = {}, context = {}) {
    if (deferBatchNormalization) return pendingCandidates(candidates, "awaiting-durable-semantic-work");
    if (!configured(config)) return pendingCandidates(candidates, "ai-unavailable");
    const maxCalls = normalizationMaxCalls(config);
    if (!maxCalls) return pendingCandidates(candidates, "ai-budget-disabled");
    const normalized = [];
    for (const [index, candidate] of (candidates || []).entries()) {
      const prepared = applyRadarCompanyNameNormalization(candidate).candidate;
      normalized.push(index < maxCalls
        ? await normalizeCandidate(prepared, config, context)
        : contractPending(prepared, "ai-budget-exhausted"));
    }
    return normalized;
  }

  async function normalizeCandidate(candidate, config, context = {}) {
    const callContext = { ...context, modelCallWarnings: [] };
    try {
      const limit = Number(config.aiSemanticNormalizationMaxAttempts ?? 3);
      const { operation, budget } = semanticCallPolicy(candidate.semanticNormalization || {},
        Number.isSafeInteger(limit) && limit > 0 ? limit : 3);
      const aiResult = await callSemanticModel(candidate, config, {
        ...callContext,
        modelCallOperationBudgets: { ...context.modelCallOperationBudgets, [operation]: budget }
      });
      const normalized = applyAiCandidateSemanticNormalization(candidate, aiResult, {
        minConfidence: config.aiSemanticNormalizationMinConfidence
          ?? config.aiNameNormalizationMinConfidence
      });
      await observeModelCall(callContext, "FINANCING_SEMANTIC_AUDIT_UNCONFIRMED", () => recordAudit("financing.radar.ai_semantic_normalization", {
        actor: "融资雷达后台",
        source: candidate.sourceProvider || "financing-discovery",
        status: normalized.semanticNormalization?.status || "",
        reason: normalized.semanticNormalization?.reason || "",
        previousCompanyName: candidate.companyName || "",
        companyName: normalized.companyName || "",
        investors: normalized.investors || "",
        industry: normalized.industry || "",
        targetLibrary: normalized.entityRouting?.targetLibrary || "unknown",
        countryOrRegion: normalized.entityRouting?.countryOrRegion || "",
        confidence: Number(aiResult?.confidence ?? 0),
        sourceTitle: candidate.sourceTitle || "",
        sourceUrl: candidate.sourceUrl || ""
      }));
      return withWarnings(applyFinancingCandidateContract(normalized), callContext);
    } catch (error) {
      if (context.signal?.aborted) throw error;
      await observeModelCall(callContext, "FINANCING_SEMANTIC_FAILURE_AUDIT_UNCONFIRMED", () => recordAudit("financing.radar.ai_semantic_normalization_failure", {
        actor: "融资雷达后台",
        source: candidate.sourceProvider || "financing-discovery",
        companyName: candidate.companyName || "",
        sourceTitle: candidate.sourceTitle || "",
        sourceUrl: candidate.sourceUrl || "",
        reason: error?.message || String(error)
      }));
      const pending = contractPending(candidate, "ai-call-failed");
      const code = modelServiceFailure(error);
      if (code) pending.semanticNormalization.serviceCode = code;
      else pending.semanticNormalization.failureClass = "content";
      if (isCandidateModelBudgetFailure(error)) {
        pending.semanticNormalization.modelFailure = Result.fail(error, resultFailureMetadata(error));
      }
      return withWarnings(pending, callContext);
    } finally { recordModelCallWarnings(context, callContext.modelCallWarnings); }
  }

  return { normalizeCandidate, normalizeCandidates };
}

function withWarnings(candidate, context) {
  if (!context.modelCallWarnings.length) return candidate;
  return { ...candidate, semanticNormalization: { ...candidate.semanticNormalization,
    modelCallWarnings: structuredClone(context.modelCallWarnings) } };
}

function pendingCandidates(candidates, reason) {
  return (candidates || []).map((candidate) => contractPending(
    applyRadarCompanyNameNormalization(candidate).candidate,
    reason
  ));
}

function contractPending(candidate, reason) {
  const pending = prepareCandidateForSemanticNormalization(candidate, reason);
  return applyFinancingCandidateContract({
    ...pending,
    ...radarCandidateWorkflowPatch(pending, RADAR_WORKFLOW_EVENTS.SEMANTIC_PENDING, {
      updatedAt: pending.discoveredAt || pending.updatedAt || ""
    })
  });
}

function defaultIsConfigured(config = {}) {
  const enabled = config.aiSemanticNormalizationEnabled ?? config.aiNameNormalizationEnabled ?? false;
  return enabled && Boolean(config.extractionApiKey) && Boolean(config.extractionBaseUrl);
}

function normalizationMaxCalls(config = {}) {
  return Math.max(0, Number(
    config.aiSemanticNormalizationMaxPerRun
    ?? config.aiNameNormalizationMaxPerRun
    ?? 0
  ));
}

module.exports = {
  createFinancingCandidateSemanticNormalizationService
};
