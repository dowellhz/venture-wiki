"use strict";

const { createModelAnalysisService } = require("./profile-ai-service.js");
const { normalizeUsCompanyAiResult } = require("./profile-rebuild-merge.js");
const { buildUsCompanyAiMaterial, buildUsCompanyAiSystemPrompt, isAbortError, signalWithTimeout } = require("./profile-rebuild-ai.js");
const { createUsCompanyComplexProfileService } = require("./profile-complex-service.js");

function createUsCompanyRuntimeProfileService(options = {}) {
  return createUsCompanyComplexProfileService({ ...options,
    getConfigValue: options.getConfigValue || options.readRuntimeEnv,
    readModelConfig: options.readModelConfig || options.getModelConfig,
    aiProfileService: options.aiProfileService || (options.getModelConfig ? createDefaultUsCompanyAiGenerator(options) : null) });
}

function createDefaultUsCompanyAiGenerator({ getModelConfig, readRuntimeEnv = () => "", fetchImpl = globalThis.fetch } = {}) {
  if (typeof getModelConfig !== "function") throw new TypeError("Model configuration must be injected at startup");
  const service = createModelAnalysisService({
    getModelConfig,
    readRuntimeEnv,
    fetchImpl,
    appendAuditEvent: async () => {},
    buildSystemPrompt: buildUsCompanyAiSystemPrompt,
    buildModelInput: async (material) => material.text || "",
    analyzeLocally: (material) => ({
      title: material.companyName || material.title || "",
      type: "公司",
      summary: "",
      sections: {},
      formattedSections: {},
      companyIntroData: {},
      confidence: "0.1",
      engine: "local"
    }),
    normalizeResult: normalizeUsCompanyAiResult,
    normalizeType: () => "公司",
    isAbortError,
    signalWithTimeout
  });
  return {
    generateUsCompanyProfile: async ({ company, sources, versions, context }) => {
      const material = buildUsCompanyAiMaterial(company, sources, versions, readRuntimeEnv);
      return service.analyzeMaterial(material, context || {});
    }
  };
}

module.exports = { createDefaultUsCompanyAiGenerator, createUsCompanyRuntimeProfileService };
