const {
  COMPANY_PROFILE_V2_ENV_KEYS,
  FINANCING_REPORT_ENV_KEYS,
  STARTUP_SITE_CONFIGS
} = require("./constants.js");
const { readEnvMap } = require("./env-store.js");
const { getModelConfig, maskModelProfile, parseProfiles } = require("./model-config.js");
const { parseDelimitedList } = require("./normalizers.js");
const {
  getBackgroundTasksConfig,
  getEditableCompanyProfileV2Config,
  getFinancingReportWorkerConfig,
  getOpenDeepResearchApiUrl,
  getOpenDeepResearchConfig
} = require("./task-config.js");
const { getWebSearchConfig } = require("./web-search-config.js");
const { getChromiumSearchConfig } = require("./chromium-search-config.js");
const { normalizeChatCompletionsUrl, normalizeWebSearchBaseUrl } = require("./url-utils.js");

async function checkRuntimeConfigConsistency(envFile) {
  const env = await readEnvMap(envFile);
  const issues = [];
  const activeId = process.env.WIKI_ACTIVE_MODEL_ID || process.env.SELECTED_AI_MODEL_ID || "deepseek";
  const qaActiveId = process.env.WIKI_QA_MODEL_ID || activeId;

  compareModelEnv(issues, env);
  compareCrawlerEnv(issues, env);
  compareChromiumSearchEnv(issues, env);
  compareWebSearchEnv(issues, env);
  compareResearchEnv(issues, env);
  compareBackgroundTaskEnv(issues, env);
  compareCompanyProfileV2Env(issues, env);
  compareFinancingEnv(issues, env);

  const fileProfiles = parseProfiles(env.get("WIKI_MODEL_PROFILES"));
  const runtimeProfiles = parseProfiles(process.env.WIKI_MODEL_PROFILES);
  const fileActive = fileProfiles.find((item) => item.id === activeId);
  const runtimeActive = runtimeProfiles.find((item) => item.id === activeId);
  const runtimeQa = runtimeProfiles.find((item) => item.id === qaActiveId);
  if (!runtimeActive) issues.push({ key: "WIKI_MODEL_PROFILES", file: Boolean(fileProfiles.length), runtime: false, message: `运行时 profiles 缺少主模型 ${activeId}` });
  if (!runtimeQa) issues.push({ key: "WIKI_MODEL_PROFILES", file: Boolean(fileProfiles.length), runtime: false, message: `运行时 profiles 缺少 Agentic QA 模型 ${qaActiveId}` });
  if (fileActive && runtimeActive) {
    compareValue(issues, "profiles.deepseek.model", fileActive.model || "", runtimeActive.model || "");
    compareValue(issues, "profiles.deepseek.baseUrl", normalizeChatCompletionsUrl(fileActive.baseUrl || ""), normalizeChatCompletionsUrl(runtimeActive.baseUrl || ""));
    compareSecretPresence(issues, "profiles.deepseek.apiKey", fileActive.apiKey || "", runtimeActive.apiKey || "");
  }

  const main = getModelConfig(null, "main");
  const qa = getModelConfig(null, "qa");
  const webSearch = getWebSearchConfig();
  return {
    ok: issues.length === 0,
    issues,
    envFile,
    file: buildFileSnapshot(env, fileProfiles),
    runtime: {
      activeId,
      qaActiveId,
      main: maskRuntimeModelConfig(main),
      qa: maskRuntimeModelConfig(qa),
      webSearch,
      chromiumSearch: getChromiumSearchConfig(),
      openDeepResearch: getOpenDeepResearchConfig(),
      backgroundTasks: getBackgroundTasksConfig(),
      companyProfileV2: getEditableCompanyProfileV2Config(),
      financingReports: getFinancingReportWorkerConfig(),
      profiles: runtimeProfiles.map(maskModelProfile)
    }
  };
}

function compareModelEnv(issues, env) {
  compareValue(issues, "WIKI_ACTIVE_MODEL_ID", env.get("WIKI_ACTIVE_MODEL_ID") || "", process.env.WIKI_ACTIVE_MODEL_ID || "");
  compareValue(issues, "WIKI_QA_MODEL_ID", env.get("WIKI_QA_MODEL_ID") || "", process.env.WIKI_QA_MODEL_ID || "");
  compareValue(issues, "DEEPSEEK_MODEL", env.get("DEEPSEEK_MODEL") || "", process.env.DEEPSEEK_MODEL || "");
  compareValue(issues, "DEEPSEEK_BASE_URL", normalizeChatCompletionsUrl(env.get("DEEPSEEK_BASE_URL") || ""), normalizeChatCompletionsUrl(process.env.DEEPSEEK_BASE_URL || ""));
  compareSecretPresence(issues, "DEEPSEEK_API_KEY", env.get("DEEPSEEK_API_KEY") || "", process.env.DEEPSEEK_API_KEY || "");
}

function compareCrawlerEnv(issues, env) {
  compareValue(issues, "SEARCH_ENABLED", env.get("SEARCH_ENABLED") || "", process.env.SEARCH_ENABLED || "");
  compareValue(issues, "STARTUP_SITE_SEARCH_ENABLED", env.get("STARTUP_SITE_SEARCH_ENABLED") || "", process.env.STARTUP_SITE_SEARCH_ENABLED || "");
  for (const site of STARTUP_SITE_CONFIGS) {
    compareValue(issues, site.envKey, env.get(site.envKey) || "", process.env[site.envKey] || "");
  }
}

function compareChromiumSearchEnv(issues, env) {
  for (const key of [
    "CHROMIUM_SEARCH_BASE_URL",
    "CHROMIUM_SEARCH_BING_BASE_URL",
    "CHROMIUM_SEARCH_BRAVE_BASE_URL",
    "CHROMIUM_SEARCH_STARTPAGE_BASE_URL",
    "CHROMIUM_SEARCH_DEFAULT_ENGINES",
    "CHROMIUM_SEARCH_ENGINE_CONFIG",
    "CHROMIUM_SEARCH_DEFAULT_LANGUAGE",
    "CHROMIUM_SEARCH_DEFAULT_CATEGORIES",
    "CHROMIUM_SEARCH_TIMEOUT_MS",
    "CHROMIUM_SEARCH_MAX_ATTEMPTS",
    "CHROMIUM_SEARCH_MAX_RESULTS"
  ]) {
    compareValue(issues, key, env.get(key) || "", process.env[key] || "");
  }
  compareSecretPresence(issues, "CHROMIUM_SEARCH_ADMIN_TOKEN", env.get("CHROMIUM_SEARCH_ADMIN_TOKEN") || "", process.env.CHROMIUM_SEARCH_ADMIN_TOKEN || "");
}

function compareWebSearchEnv(issues, env) {
  const fileProvider = env.get("WEB_SEARCH_PROVIDER") || "";
  const runtimeProvider = process.env.WEB_SEARCH_PROVIDER || "";
  compareValue(issues, "WEB_SEARCH_ENABLED", env.get("WEB_SEARCH_ENABLED") || "", process.env.WEB_SEARCH_ENABLED || "");
  compareValue(issues, "WEB_SEARCH_PROVIDER", fileProvider, runtimeProvider);
  compareValue(issues, "WEB_SEARCH_MODEL", env.get("WEB_SEARCH_MODEL") || "", process.env.WEB_SEARCH_MODEL || "");
  compareValue(issues, "WEB_SEARCH_BASE_URL", normalizeWebSearchBaseUrl(env.get("WEB_SEARCH_BASE_URL") || "", fileProvider || "deepseek"), normalizeWebSearchBaseUrl(process.env.WEB_SEARCH_BASE_URL || "", runtimeProvider || "deepseek"));
  compareSecretPresence(issues, "WEB_SEARCH_API_KEY", env.get("WEB_SEARCH_API_KEY") || "", process.env.WEB_SEARCH_API_KEY || "");
}

function compareResearchEnv(issues, env) {
  compareValue(issues, "OPEN_DEEP_RESEARCH_API_URL", getOpenDeepResearchApiUrl(env.get("OPEN_DEEP_RESEARCH_API_URL")), getOpenDeepResearchApiUrl());
  compareValue(issues, "OPEN_DEEP_RESEARCH_ASSISTANT_ID", env.get("OPEN_DEEP_RESEARCH_ASSISTANT_ID") || "", process.env.OPEN_DEEP_RESEARCH_ASSISTANT_ID || "");
  compareValue(issues, "OPEN_DEEP_RESEARCH_MODEL", env.get("OPEN_DEEP_RESEARCH_MODEL") || "", process.env.OPEN_DEEP_RESEARCH_MODEL || "");
  compareValue(issues, "OPEN_DEEP_RESEARCH_SEARCH_API", env.get("OPEN_DEEP_RESEARCH_SEARCH_API") || "", process.env.OPEN_DEEP_RESEARCH_SEARCH_API || "");
  compareValue(issues, "OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT", env.get("OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT") || "", process.env.OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT || "");
  compareValue(issues, "OPEN_DEEP_RESEARCH_TIMEOUT_MS", env.get("OPEN_DEEP_RESEARCH_TIMEOUT_MS") || "", process.env.OPEN_DEEP_RESEARCH_TIMEOUT_MS || "");
  compareValue(issues, "RAG_MODEL_INPUT_TIMEOUT_MS", env.get("RAG_MODEL_INPUT_TIMEOUT_MS") || "", process.env.RAG_MODEL_INPUT_TIMEOUT_MS || "");
  compareValue(issues, "INDUSTRY_RESEARCH_AUTO_APPROVE", env.get("INDUSTRY_RESEARCH_AUTO_APPROVE") || "", process.env.INDUSTRY_RESEARCH_AUTO_APPROVE || "");
}

function compareBackgroundTaskEnv(issues, env) {
  compareValue(issues, "WIKI_LINT_WORKER_ENABLED", env.get("WIKI_LINT_WORKER_ENABLED") || "", process.env.WIKI_LINT_WORKER_ENABLED || "");
  compareValue(issues, "WIKI_LINT_WORKER_INTERVAL_MS", env.get("WIKI_LINT_WORKER_INTERVAL_MS") || "", process.env.WIKI_LINT_WORKER_INTERVAL_MS || "");
  compareValue(issues, "WIKI_SUBSCRIBED_INDUSTRIES", env.get("WIKI_SUBSCRIBED_INDUSTRIES") || "", process.env.WIKI_SUBSCRIBED_INDUSTRIES || "");
}

function compareCompanyProfileV2Env(issues, env) {
  for (const key of COMPANY_PROFILE_V2_ENV_KEYS) {
    compareValue(issues, key, env.get(key) || "", process.env[key] || "");
  }
}

function compareFinancingEnv(issues, env) {
  for (const key of FINANCING_REPORT_ENV_KEYS) compareValue(issues, key, env.get(key) || "", process.env[key] || "");
  for (const key of [
    "FINANCING_RADAR_WORKER_ENABLED",
    "FINANCING_RADAR_INTERVAL_MS",
    "FINANCING_RADAR_RUN_AT",
    "FINANCING_RADAR_RUN_ON_START",
    "FINANCING_RADAR_LOOKBACK_DAYS",
    "FINANCING_RADAR_DRAFT_PUBLICATION_MAX_AGE_DAYS",
    "FINANCING_RADAR_MAX_CANDIDATES",
    "FINANCING_RADAR_HISTORY_MAX_CANDIDATES",
    "FINANCING_RADAR_AUTO_INGEST_ENABLED",
    "FINANCING_RADAR_AUTO_INGEST_MAX_PER_RUN",
    "FINANCING_RADAR_AUTO_INGEST_MAX_ATTEMPTS",
    "FINANCING_RADAR_AUTO_UPDATE_EXISTING",
    "FINANCING_RADAR_FEISHU_NOTIFY_ENABLED",
    "FINANCING_RADAR_SEARCH_TIMEOUT_MS"
  ]) {
    compareValue(issues, key, env.get(key) || "", process.env[key] || "");
  }
}

function buildFileSnapshot(env, fileProfiles) {
  return {
    activeId: env.get("WIKI_ACTIVE_MODEL_ID") || "",
    qaActiveId: env.get("WIKI_QA_MODEL_ID") || "",
    deepseekModel: env.get("DEEPSEEK_MODEL") || "",
    deepseekBaseUrl: env.get("DEEPSEEK_BASE_URL") || "",
    deepseekApiKeyConfigured: Boolean(env.get("DEEPSEEK_API_KEY")),
    webSearch: {
      enabled: env.get("WEB_SEARCH_ENABLED") || "",
      provider: env.get("WEB_SEARCH_PROVIDER") || "",
      model: env.get("WEB_SEARCH_MODEL") || "",
      baseUrl: env.get("WEB_SEARCH_BASE_URL") || "",
      apiKeyConfigured: Boolean(env.get("WEB_SEARCH_API_KEY"))
    },
    openDeepResearch: {
      baseUrl: getOpenDeepResearchApiUrl(env.get("OPEN_DEEP_RESEARCH_API_URL")),
      assistantId: env.get("OPEN_DEEP_RESEARCH_ASSISTANT_ID") || "",
      model: env.get("OPEN_DEEP_RESEARCH_MODEL") || "",
      searchApi: env.get("OPEN_DEEP_RESEARCH_SEARCH_API") || "",
      searchEndpoint: env.get("OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT") || "",
      timeoutMs: env.get("OPEN_DEEP_RESEARCH_TIMEOUT_MS") || "",
      autoApprove: env.get("INDUSTRY_RESEARCH_AUTO_APPROVE") || "",
      ragModelInputTimeoutMs: env.get("RAG_MODEL_INPUT_TIMEOUT_MS") || ""
    },
    crawler: {
      enabled: env.get("SEARCH_ENABLED") || "",
      startupSiteEnabled: env.get("STARTUP_SITE_SEARCH_ENABLED") || "",
      startupSites: STARTUP_SITE_CONFIGS.map((site) => ({ id: site.id, name: site.name, enabled: env.get(site.envKey) || "" }))
    },
    chromiumSearch: {
      baseUrl: env.get("CHROMIUM_SEARCH_BASE_URL") || "",
      bingBaseUrl: env.get("CHROMIUM_SEARCH_BING_BASE_URL") || "",
      braveBaseUrl: env.get("CHROMIUM_SEARCH_BRAVE_BASE_URL") || "",
      startpageBaseUrl: env.get("CHROMIUM_SEARCH_STARTPAGE_BASE_URL") || "",
      defaultEngines: env.get("CHROMIUM_SEARCH_DEFAULT_ENGINES") || "",
      engineConfig: env.get("CHROMIUM_SEARCH_ENGINE_CONFIG") || "",
      defaultLanguage: env.get("CHROMIUM_SEARCH_DEFAULT_LANGUAGE") || "",
      defaultCategories: env.get("CHROMIUM_SEARCH_DEFAULT_CATEGORIES") || "",
      timeoutMs: env.get("CHROMIUM_SEARCH_TIMEOUT_MS") || "",
      maxAttempts: env.get("CHROMIUM_SEARCH_MAX_ATTEMPTS") || "",
      maxResults: env.get("CHROMIUM_SEARCH_MAX_RESULTS") || "",
      adminTokenConfigured: Boolean(env.get("CHROMIUM_SEARCH_ADMIN_TOKEN"))
    },
    backgroundTasks: {
      wikiLintEnabled: env.get("WIKI_LINT_WORKER_ENABLED") || "",
      wikiLintIntervalMs: env.get("WIKI_LINT_WORKER_INTERVAL_MS") || "",
      subscribedIndustries: parseDelimitedList(env.get("WIKI_SUBSCRIBED_INDUSTRIES") || "")
    },
    companyProfileV2: getEditableCompanyProfileV2Config(
      Object.fromEntries(COMPANY_PROFILE_V2_ENV_KEYS.map((key) => [key, env.get(key) || ""]))
    ),
    financingReports: Object.fromEntries(FINANCING_REPORT_ENV_KEYS.map((key) => [key, env.get(key) || ""])),
    financingRadar: {
      enabled: env.get("FINANCING_RADAR_WORKER_ENABLED") || "",
      intervalMs: env.get("FINANCING_RADAR_INTERVAL_MS") || "",
      runAt: env.get("FINANCING_RADAR_RUN_AT") || "",
      runOnStart: env.get("FINANCING_RADAR_RUN_ON_START") || "",
      lookbackDays: env.get("FINANCING_RADAR_LOOKBACK_DAYS") || "",
      draftPublicationMaxAgeDays: env.get("FINANCING_RADAR_DRAFT_PUBLICATION_MAX_AGE_DAYS") || "",
      maxCandidates: env.get("FINANCING_RADAR_MAX_CANDIDATES") || "",
      historyMaxCandidates: env.get("FINANCING_RADAR_HISTORY_MAX_CANDIDATES") || "",
      autoIngestEnabled: env.get("FINANCING_RADAR_AUTO_INGEST_ENABLED") || "",
      autoIngestMaxPerRun: env.get("FINANCING_RADAR_AUTO_INGEST_MAX_PER_RUN") || "",
      autoIngestMaxAttempts: env.get("FINANCING_RADAR_AUTO_INGEST_MAX_ATTEMPTS") || "",
      autoUpdateExisting: env.get("FINANCING_RADAR_AUTO_UPDATE_EXISTING") || "",
      feishuNotifyEnabled: env.get("FINANCING_RADAR_FEISHU_NOTIFY_ENABLED") || "",
      searchTimeoutMs: env.get("FINANCING_RADAR_SEARCH_TIMEOUT_MS") || ""
    },
    profiles: fileProfiles.map(maskModelProfile)
  };
}

function compareValue(issues, key, fileValue, runtimeValue) {
  const file = String(fileValue || "");
  const runtime = String(runtimeValue || "");
  if (file !== runtime) issues.push({ key, file, runtime, message: `${key} 文件与运行时不一致` });
}

function compareSecretPresence(issues, key, fileValue, runtimeValue) {
  const file = Boolean(fileValue);
  const runtime = Boolean(runtimeValue);
  if (file !== runtime) issues.push({ key, file, runtime, message: `${key} 文件与运行时密钥配置状态不一致` });
}

function maskRuntimeModelConfig(config = {}) {
  return {
    id: config.id,
    provider: config.provider,
    displayName: config.displayName,
    model: config.model,
    baseUrl: config.baseUrl,
    apiKeyConfigured: config.apiKeyConfigured,
    apiKeyMask: config.apiKeyMask
  };
}

module.exports = {
  checkRuntimeConfigConsistency
};
