"use strict";

const { semanticOperation } = require("./semantic-service-recovery.js");
const { Result } = require("../shared/result.js");
const { buildCandidateSemanticNormalizationPrompt } = require("./financing-discovery-prompts.js");

function createFinancingCandidateSemanticNormalizationAiService({ structuredModelService } = {}) {
  async function normalizeCandidate(candidate = {}, context = {}) {
    if (!structuredModelService?.generateJson) return Result.fail("融资候选语义核验模型不可用");
    const generation = await structuredModelService.generateJson({
      label: "融资候选语义核验",
      operation: semanticOperation(candidate.semanticNormalization),
      checkpointVersion: "financing-semantic-normalization-v1",
      usageType: "公司研究",
      timeoutMs: positiveNumber(context.timeoutMs, 30000),
      maxTokens: 1200,
      maxAttempts: 2,
      temperature: 0,
      auditMeta: {
        candidateId: candidate.id || "",
        companyName: candidate.companyName || "",
        sourceUrl: candidate.sourceUrl || ""
      },
      prompt: buildCandidateSemanticNormalizationPrompt(candidate)
    }, context);
    if (!generation?.ok) return generation || Result.fail("融资候选语义核验失败");
    return Result.ok({ value: generation.value });
  }

  return { normalizeCandidate };
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

module.exports = { createFinancingCandidateSemanticNormalizationAiService };
