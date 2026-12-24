const modelLanguageService = require("./model-language-service.js");
const { parseJsonObject } = require("./model-json-response.js");
const { resolveModelRequestUrl: modelRequestUrl } = require("./model-request-utils.js");
const { createMarkdownEntryAiService } = require("./markdown-entry-ai-service.js");
const { createStructuredJsonModelService } = require("./structured-json-model-service.js");
const { buildModelInputWithTimeout } = require("./model-input-timeout-service.js");
const {
  buildSourcePriorityText
} = require("../shared-ai/model-analysis-prompt-utils.js");

function createModelAnalysisService({
  readRuntimeEnv = () => "",
  getModelConfig,
  appendAuditEvent,
  buildSystemPrompt,
  buildModelInput,
  analyzeLocally,
  normalizeResult,
  normalizeType,
  isAbortError,
  signalWithTimeout,
  createCompanyModelAnalysisCapabilities = null,
  createUsCompanyModelAnalysisCapabilities = null
}) {
  const companyCapabilities = typeof createCompanyModelAnalysisCapabilities === "function"
    ? createCompanyModelAnalysisCapabilities({
        readRuntimeEnv,
        getRuntimeValue: readRuntimeEnv,
        getModelConfig,
        appendAuditEvent,
        buildSystemPrompt,
        buildModelInput,
        analyzeLocally,
        normalizeResult,
        normalizeType,
        isAbortError,
        signalWithTimeout,
        modelRequestUrl,
        parseJsonObject
      })
    : createUnavailableCompanyCapabilities();
  const markdownService = createMarkdownEntryAiService({
    readRuntimeEnv,
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout,
    isAbortError,
    modelRequestUrl
  });
  const usCompanyCapabilities = typeof createUsCompanyModelAnalysisCapabilities === "function"
    ? createUsCompanyModelAnalysisCapabilities({
        readRuntimeEnv,
        getModelConfig,
        appendAuditEvent,
        signalWithTimeout,
        isAbortError,
        modelRequestUrl,
        parseJsonObject,
        structuredJsonModelService: createStructuredJsonModelService({
          readRuntimeEnv,
          getModelConfig,
          appendAuditEvent,
          signalWithTimeout
        })
      })
    : createUnavailableUsCompanyCapabilities();

  return {
    analyzeMaterial: companyCapabilities.analyzeMaterial,
    getMarkdownGenerationRevisions: markdownService.getMarkdownGenerationRevisions,
    polishMarkdownEntry: markdownService.polishMarkdownEntry,
    summarizeMarkdownEntry: markdownService.summarizeMarkdownEntry,
    extractCompanyCeoNames: companyCapabilities.extractCompanyCeoNames,
    classifyCompanyDirectory: companyCapabilities.classifyCompanyDirectory,
    classifyCompanySourcePages: companyCapabilities.classifyCompanySourcePages,
    normalizeUsCompanyRadarCandidate: usCompanyCapabilities.normalizeUsCompanyRadarCandidate,
    planUsCompanySourceCorrection: usCompanyCapabilities.planUsCompanySourceCorrection,
    extractUsCompanyDiscoveryEvent: usCompanyCapabilities.extractUsCompanyDiscoveryEvent
  };
}

function createUnavailableCompanyCapabilities() {
  const unavailable = async () => {
    throw new Error("Company model capabilities were not injected");
  };
  return {
    analyzeMaterial: unavailable,
    extractCompanyCeoNames: unavailable,
    classifyCompanyDirectory: unavailable,
    classifyCompanySourcePages: unavailable
  };
}

function createUnavailableUsCompanyCapabilities() {
  const unavailable = async () => {
    throw new Error("US Company model capabilities were not injected");
  };
  return {
    normalizeUsCompanyRadarCandidate: unavailable,
    planUsCompanySourceCorrection: unavailable,
    extractUsCompanyDiscoveryEvent: unavailable
  };
}

module.exports = {
  createModelAnalysisService,
  parseJsonObject,
  buildSourcePriorityText,
  buildModelInputWithTimeout,
  detectLanguageProfile: modelLanguageService.detectLanguageProfile,
  shouldTranslateToChinese: modelLanguageService.shouldTranslateToChinese,
  shouldTranslateGeneratedCompanyText: modelLanguageService.shouldTranslateGeneratedCompanyText
};
