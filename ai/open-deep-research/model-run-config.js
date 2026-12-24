"use strict";


const DEFAULT_ODR_SEARCH_ENDPOINT = "http://127.0.0.1:1234/api/odr/search";
const PROTECTED_SEARCH_CONFIG_KEYS = [
  "search_api",
  "search_endpoint",
  "search_auth_token",
  "search_headers",
  "search_scope"
];

function buildModelRunConfig(getModelConfig, role = "main", readRuntimeEnv = () => undefined) {
  if (typeof getModelConfig !== "function") return null;
  const modelConfig = getModelConfig(null, role);
  if (!modelConfig || typeof modelConfig !== "object") return null;
  const apiKey = String(modelConfig.apiKey || "").trim();
  const baseUrl = String(modelConfig.baseUrl || "").trim();
  const model = String(modelConfig.model || "").trim();
  const provider = String(modelConfig.providerId || modelConfig.provider || modelConfig.id || "").trim();
  const deepResearchModel = String(readRuntimeEnv("OPEN_DEEP_RESEARCH_MODEL") || "").trim()
    || toOpenDeepResearchModelName(provider, model);
  const summarizationModel = readRoleModel("SUMMARIZATION", deepResearchModel, readRuntimeEnv);
  const researchModel = readRoleModel("RESEARCH", deepResearchModel, readRuntimeEnv);
  const compressionModel = readRoleModel("COMPRESSION", deepResearchModel, readRuntimeEnv);
  const finalReportModel = readRoleModel("FINAL_REPORT", deepResearchModel, readRuntimeEnv);
  const searchApi = String(readRuntimeEnv("OPEN_DEEP_RESEARCH_SEARCH_API") || "wiki").trim();
  const searchEndpoint = String(
    readRuntimeEnv("OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT") || DEFAULT_ODR_SEARCH_ENDPOINT
  ).trim();
  const searchToken = String(
    readRuntimeEnv("OPEN_DEEP_RESEARCH_SEARCH_TOKEN")
      || readRuntimeEnv("INTERNAL_API_TOKEN")
      || ""
  ).trim();
  const finalReportMaxTokens = boundedPositiveInteger(
    readRuntimeEnv("OPEN_DEEP_RESEARCH_FINAL_REPORT_MAX_TOKENS"),
    20000,
    1000,
    50000
  );
  const maxConcurrentResearchUnits = boundedPositiveInteger(
    readRuntimeEnv("OPEN_DEEP_RESEARCH_MAX_CONCURRENT_RESEARCH_UNITS"),
    2,
    1,
    4
  );
  const maxResearcherIterations = boundedPositiveInteger(
    readRuntimeEnv("OPEN_DEEP_RESEARCH_MAX_RESEARCHER_ITERATIONS"),
    5,
    1,
    6
  );
  const maxReactToolCalls = boundedPositiveInteger(
    readRuntimeEnv("OPEN_DEEP_RESEARCH_MAX_REACT_TOOL_CALLS"),
    8,
    1,
    10
  );
  const maxSearchQueries = boundedPositiveInteger(
    readRuntimeEnv("OPEN_DEEP_RESEARCH_MAX_SEARCH_QUERIES"),
    3,
    1,
    5
  );
  const maxSearchResults = boundedPositiveInteger(
    readRuntimeEnv("OPEN_DEEP_RESEARCH_MAX_SEARCH_RESULTS"),
    4,
    1,
    5
  );
  const maxSearchResultChars = boundedPositiveInteger(
    readRuntimeEnv("OPEN_DEEP_RESEARCH_MAX_SEARCH_RESULT_CHARS"),
    3000,
    800,
    4000
  );
  const configurable = compactObject({
    search_api: searchApi,
    search_endpoint: searchEndpoint,
    search_auth_token: searchToken,
    search_headers: searchToken ? { Authorization: `Bearer ${searchToken}` } : null,
    search_scope: "mixed",
    allow_clarification: false,
    max_concurrent_research_units: maxConcurrentResearchUnits,
    max_researcher_iterations: maxResearcherIterations,
    max_react_tool_calls: maxReactToolCalls,
    max_search_queries: maxSearchQueries,
    max_search_results: maxSearchResults,
    max_search_result_chars: maxSearchResultChars,
    summarization_model: summarizationModel,
    research_model: researchModel,
    compression_model: compressionModel,
    final_report_model: finalReportModel,
    final_report_model_max_tokens: finalReportMaxTokens,
    apiKeys: compactObject({
      OPENAI_API_KEY: provider === "openai" ? apiKey : "",
      ANTHROPIC_API_KEY: provider === "anthropic" ? apiKey : "",
      GOOGLE_API_KEY: provider === "google" ? apiKey : "",
      TAVILY_API_KEY: readRuntimeEnv("TAVILY_API_KEY") || ""
    }),
    llm_provider: provider,
    llm_model: model,
    llm_base_url: baseUrl,
    llm_api_key: apiKey,
    model_provider: provider,
    model,
    model_name: model,
    base_url: baseUrl,
    api_key: apiKey,
    openai_api_key: apiKey,
    api_format: modelConfig.apiFormat || ""
  });
  if (!Object.keys(configurable).length) return null;
  return {
    configurable,
    metadata: compactObject({
      wiki_model_id: modelConfig.id || "",
      wiki_model_provider: provider,
      wiki_model_role: role
    })
  };
}

function readRoleModel(role, fallback, readRuntimeEnv) {
  return String(readRuntimeEnv(`OPEN_DEEP_RESEARCH_${role}_MODEL`) || "").trim() || fallback;
}

function boundedPositiveInteger(value, fallback, min, max) {
  const number = Number.parseInt(value, 10);
  return Number.isInteger(number) && number > 0
    ? Math.max(min, Math.min(max, number))
    : fallback;
}

function toOpenDeepResearchModelName(provider, model) {
  const normalizedProvider = String(provider || "").trim().toLowerCase();
  const normalizedModel = String(model || "").trim();
  if (!normalizedModel) return "";
  if (/^[a-z][a-z0-9_-]*:/i.test(normalizedModel)) return normalizedModel;
  if (normalizedProvider === "deepseek") {
    if (/^deepseek-v4-/i.test(normalizedModel)) return "deepseek:deepseek-chat";
    return `deepseek:${normalizedModel}`;
  }
  if (normalizedProvider === "openai") return `openai:${normalizedModel}`;
  if (normalizedProvider === "anthropic") return `anthropic:${normalizedModel}`;
  if (normalizedProvider === "google") return `google_genai:${normalizedModel}`;
  return normalizedModel;
}

function mergeRunConfig(baseConfig, overrideConfig) {
  if (!baseConfig && (!overrideConfig || typeof overrideConfig !== "object")) return null;
  if (!overrideConfig || typeof overrideConfig !== "object") return baseConfig;
  const mergedConfig = {
    ...(baseConfig || {}),
    ...overrideConfig,
    configurable: {
      ...(baseConfig?.configurable || {}),
      ...(overrideConfig.configurable || {})
    },
    metadata: {
      ...(baseConfig?.metadata || {}),
      ...(overrideConfig.metadata || {})
    }
  };
  for (const key of PROTECTED_SEARCH_CONFIG_KEYS) {
    if (Object.hasOwn(baseConfig?.configurable || {}, key)) {
      mergedConfig.configurable[key] = baseConfig.configurable[key];
    } else {
      delete mergedConfig.configurable[key];
    }
  }
  return mergedConfig;
}

function compactObject(value = {}) {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined && item !== null && String(item).trim() !== "")
  );
}

module.exports = {
  buildModelRunConfig,
  compactObject,
  mergeRunConfig,
  toOpenDeepResearchModelName
};
