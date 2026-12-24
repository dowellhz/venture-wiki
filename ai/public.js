"use strict";

const modelLanguageService = require("./model-language-service.js");
const { createMarkdownEntryAiService, stripMarkdownFence } = require("./markdown-entry-ai-service.js");
const { RETIRED_MODEL_BUDGET_KIND } = require("./model-budget-retirement.js");
const { observeModelBudget } = require("./model-budget-observation.js");
const { createStructuredJsonModelService } = require("./structured-json-model-service.js");
const { runStructuredJsonModelCheckpoint } = require("./structured-json-model-checkpoint.js");
const {
  observeModelCall,
  recordModelCallWarnings,
  recordModelResultWarnings
} = require("../shared/model-call-observation.js");
const { executeCompanyModelRequest } = require("./company-model-checkpoint-request.js");
const { traceModelPrompt, traceModelResponse } = require("./model-prompt-trace-service.js");
const { normalizeModelMessages, resolveModelRequestUrl } = require("./model-request-utils.js");
const { buildModelInputWithTimeout } = require("./model-input-timeout-service.js");
const { createModelAnalysisService } = require("./model-analysis-service.js");
const {
  createAgenticResearchRunner, defaultProgressMessage
} = require("./open-deep-research/agentic-research-runner.js");

const { createModelTextGenerationService } = require("./model-text-generation-service.js");
const { createOdrSearchService } = require("./odr-search-service.js");
const {
  inspectOpenDeepResearchTransportError,
  isRetryableOpenDeepResearchTransportError
} = require("./open-deep-research/transport-error-policy.js");

module.exports = {
  ...require("./model-execution-public.js"),
  createModelTextGenerationService,
  createOdrSearchService,
  defaultProgressMessage,
  inspectOpenDeepResearchTransportError,
  isRetryableOpenDeepResearchTransportError,
  createAgenticResearchRunner,
  createMarkdownEntryAiService,
  createModelAnalysisService,
  createStructuredJsonModelService,
  buildModelInputWithTimeout,
  executeCompanyModelRequest,
  modelLanguageService,
  normalizeModelMessages,
  observeModelBudget,
  observeModelCall,
  resolveModelRequestUrl,
  recordModelCallWarnings,
  recordModelResultWarnings,
  RETIRED_MODEL_BUDGET_KIND,
  runStructuredJsonModelCheckpoint,
  stripMarkdownFence,
  traceModelPrompt,
  traceModelResponse
};
