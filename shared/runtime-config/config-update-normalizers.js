const { STARTUP_SITE_CONFIGS } = require("./constants.js");
const { getRawFeishuConnections, normalizeFeishuConnection } = require("./feishu-config.js");
const { getDefaultModelProfiles, getStoredModelProfiles, normalizeModelProfile, profilesFindByProvider } = require("./model-config.js");
const {
  clampInt,
  hoursToMs,
  minutesToMs,
  normalizeBoundedNumberList,
  normalizeDelimitedList,
  normalizeTimeOfDay,
  normalizeToggle,
  positiveInt,
  secondsToMs,
  setIfNonEmpty,
  setIfPresent
} = require("./normalizers.js");
const { isMaskedSecretValue, maskSecret, resolveMaskedSecret } = require("./secret.js");
const { getOpenDeepResearchApiUrl } = require("./task-config.js");
const { normalizeWebSearchBaseUrl } = require("./url-utils.js");
const { normalizeCategories: normalizeChromiumSearchCategories } = require("./chromium-search-config.js");
const { normalizeChromiumSearchEngineConfig, normalizeChromiumSearchEngines } = require("../chromium-search-engine-config.js");
const {
  normalizeCompanyProfileV2Mode
} = require("../../shared-company/company-profile-mode-service.js");

function normalizeRuntimeConfigUpdates(payload = {}) {
  const updates = {};
  if (Object.prototype.hasOwnProperty.call(payload, "model")) normalizeModelConfigUpdate(updates, payload.model || {});
  if (Object.prototype.hasOwnProperty.call(payload, "webSearch")) normalizeWebSearchConfigUpdate(updates, payload.webSearch || {});
  if (Object.prototype.hasOwnProperty.call(payload, "openDeepResearch")) normalizeOpenDeepResearchConfigUpdate(updates, payload.openDeepResearch || {});
  if (Object.prototype.hasOwnProperty.call(payload, "crawler")) normalizeCrawlerConfigUpdate(updates, payload.crawler || {});
  if (Object.prototype.hasOwnProperty.call(payload, "chromiumSearch")) normalizeChromiumSearchConfigUpdate(updates, payload.chromiumSearch || {});
  if (Object.prototype.hasOwnProperty.call(payload, "feishu")) normalizeFeishuConfigUpdate(updates, payload.feishu || {});
  if (Object.prototype.hasOwnProperty.call(payload, "backgroundTasks")) normalizeBackgroundTasksConfigUpdate(updates, payload.backgroundTasks || {});
  if (Object.prototype.hasOwnProperty.call(payload, "companyProfileV2")) normalizeCompanyProfileV2ConfigUpdate(updates, payload.companyProfileV2 || {});
  if (Object.prototype.hasOwnProperty.call(payload, "financingReports")) normalizeFinancingReportWorkerConfigUpdate(updates, payload.financingReports || {});
  if (Object.prototype.hasOwnProperty.call(payload, "financingRadar")) normalizeFinancingRadarConfigUpdate(updates, payload.financingRadar || {});
  return updates;
}

function normalizeCompanyProfileV2ConfigUpdate(updates, config = {}) {
  if (!config || typeof config !== "object") return;
  if (Object.prototype.hasOwnProperty.call(config, "mode")) {
    const mode = String(config.mode || "").trim();
    setIfPresent(updates, "COMPANY_PROFILE_V2_MODE", mode
      ? normalizeCompanyProfileV2Mode(mode)
      : "");
  }
  if (Object.prototype.hasOwnProperty.call(config, "remediationEnabled")) {
    setIfPresent(
      updates,
      "COMPANY_PROFILE_V2_REMEDIATION_ENABLED",
      normalizeToggle(config.remediationEnabled, "")
    );
  }
  setOptionalBoundedInteger(
    updates,
    "COMPANY_PROFILE_V2_REMEDIATION_MAX_ATTEMPTS",
    config,
    "maxAttempts",
    3,
    1,
    5
  );
  setOptionalBoundedInteger(
    updates,
    "COMPANY_PROFILE_V2_REMEDIATION_MAX_DEFERRED_CYCLES",
    config,
    "maxDeferredCycles",
    3,
    0,
    12
  );
}

function setOptionalBoundedInteger(updates, envKey, config, field, fallback, min, max) {
  if (!Object.prototype.hasOwnProperty.call(config, field)) return;
  const raw = String(config[field] ?? "").trim();
  setIfPresent(updates, envKey, raw ? clampInt(raw, fallback, min, max) : "");
}

function normalizeFeishuConfigUpdate(updates, feishu = {}) {
  const existing = getRawFeishuConnections();
  const rawConnections = Array.isArray(feishu.connections) && feishu.connections.length ? feishu.connections : [feishu];
  const connections = rawConnections
    .map((item, index) => normalizeFeishuConnection(resolveMaskedFeishuSecrets(item, existing, index), index))
    .filter((item) => item.name || item.appId || item.appSecret || item.verificationToken);
  setIfPresent(updates, "WIKI_FEISHU_CONNECTIONS", JSON.stringify(connections));
  const active = connections.find((item) => item.enabled === "1") || connections[0] || {};
  setIfPresent(updates, "FEISHU_ENABLED", active.enabled || "");
  setIfPresent(updates, "FEISHU_APP_ID", active.appId || "");
  setIfPresent(updates, "FEISHU_APP_SECRET", active.appSecret || "");
  setIfPresent(updates, "FEISHU_VERIFICATION_TOKEN", active.verificationToken || "");
  setIfPresent(updates, "FEISHU_SUBSCRIPTION_MODE", active.subscriptionMode || "");
  setIfPresent(updates, "FEISHU_DEFAULT_COMPANY", active.defaultCompanyName || "");
  setIfPresent(updates, "FEISHU_BASE_URL", active.baseUrl || "https://open.feishu.cn");
}

function resolveMaskedFeishuSecrets(raw = {}, existing = [], index = 0) {
  const current = existing.find((item) => item.id && item.id === raw.id) || existing[index] || {};
  return {
    ...raw,
    appId: resolveMaskedSecret(raw.appId, current.appId),
    appSecret: resolveMaskedSecret(raw.appSecret, current.appSecret),
    verificationToken: resolveMaskedSecret(raw.verificationToken, current.verificationToken)
  };
}

function normalizeBackgroundTasksConfigUpdate(updates, backgroundTasks = {}) {
  if (!backgroundTasks || typeof backgroundTasks !== "object") return;
  setIfPresent(updates, "WIKI_LINT_WORKER_ENABLED", backgroundTasks.wikiLintEnabled);
  if (Object.prototype.hasOwnProperty.call(backgroundTasks, "wikiLintIntervalMinutes")) {
    setIfPresent(updates, "WIKI_LINT_WORKER_INTERVAL_MS", minutesToMs(backgroundTasks.wikiLintIntervalMinutes, 10));
  }
  if (Object.prototype.hasOwnProperty.call(backgroundTasks, "subscribedIndustries")) {
    setIfPresent(updates, "WIKI_SUBSCRIBED_INDUSTRIES", normalizeDelimitedList(backgroundTasks.subscribedIndustries).join(","));
  }
}

function normalizeFinancingReportWorkerConfigUpdate(updates, financingReports = {}) {
  if (!financingReports || typeof financingReports !== "object") return;
  setIfPresent(updates, "FINANCING_REPORT_WORKER_ENABLED", financingReports.enabled);
  if (Object.prototype.hasOwnProperty.call(financingReports, "pollMinutes")) {
    setIfPresent(updates, "FINANCING_REPORT_POLL_MS", minutesToMs(financingReports.pollMinutes, 30));
  }
  setIfPresent(updates, "FINANCING_REPORT_RUN_ON_START", financingReports.runOnStart);
  setIfPresent(updates, "FINANCING_REPORT_WEEKLY_ENABLED", financingReports.weeklyEnabled);
  setIfPresent(updates, "FINANCING_REPORT_WEEKLY_RUN_DAY", clampInt(financingReports.weeklyRunDay, 1, 0, 6));
  if (Object.prototype.hasOwnProperty.call(financingReports, "weeklyRunAt")) {
    setIfPresent(updates, "FINANCING_REPORT_WEEKLY_RUN_AT", normalizeTimeOfDay(financingReports.weeklyRunAt) || "09:00");
  }
  setIfPresent(updates, "FINANCING_REPORT_WEEKLY_LOOKBACK_DAYS", positiveInt(financingReports.weeklyLookbackDays, 7));
  setIfPresent(updates, "FINANCING_REPORT_MONTHLY_ENABLED", financingReports.monthlyEnabled);
  if (Object.prototype.hasOwnProperty.call(financingReports, "monthlyRunDays")) {
    setIfPresent(updates, "FINANCING_REPORT_MONTHLY_RUN_DAYS", "1");
  }
  if (Object.prototype.hasOwnProperty.call(financingReports, "monthlyRunAt")) {
    setIfPresent(updates, "FINANCING_REPORT_MONTHLY_RUN_AT", normalizeTimeOfDay(financingReports.monthlyRunAt) || "09:30");
  }
  setIfPresent(updates, "FINANCING_REPORT_MONTHLY_LOOKBACK_DAYS", positiveInt(financingReports.monthlyLookbackDays, 31));
  setIfPresent(updates, "FINANCING_REPORT_SEMIANNUAL_ENABLED", financingReports.semiannualEnabled);
  setIfPresent(updates, "FINANCING_REPORT_SEMIANNUAL_RUN_MONTHS", normalizeBoundedNumberList(financingReports.semiannualRunMonths, [1, 7], 1, 12).join(","));
  setIfPresent(updates, "FINANCING_REPORT_SEMIANNUAL_RUN_DAY", clampInt(financingReports.semiannualRunDay, 1, 1, 31));
  if (Object.prototype.hasOwnProperty.call(financingReports, "semiannualRunAt")) {
    setIfPresent(updates, "FINANCING_REPORT_SEMIANNUAL_RUN_AT", normalizeTimeOfDay(financingReports.semiannualRunAt) || "10:00");
  }
  setIfPresent(updates, "FINANCING_REPORT_SEMIANNUAL_LOOKBACK_DAYS", positiveInt(financingReports.semiannualLookbackDays, 365));
}

function normalizeOpenDeepResearchConfigUpdate(updates, openDeepResearch = {}) {
  if (!openDeepResearch || typeof openDeepResearch !== "object") return;
  setIfPresent(updates, "OPEN_DEEP_RESEARCH_API_URL", getOpenDeepResearchApiUrl(openDeepResearch.baseUrl));
  setIfPresent(updates, "OPEN_DEEP_RESEARCH_ASSISTANT_ID", String(openDeepResearch.assistantId || "").trim());
  setIfPresent(updates, "OPEN_DEEP_RESEARCH_MODEL", String(openDeepResearch.model || "").trim());
  setIfPresent(updates, "OPEN_DEEP_RESEARCH_SEARCH_API", String(openDeepResearch.searchApi || "").trim());
  setIfPresent(updates, "OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT", String(openDeepResearch.searchEndpoint || "").trim());
  if (Object.prototype.hasOwnProperty.call(openDeepResearch, "timeoutMinutes")) {
    setIfPresent(updates, "OPEN_DEEP_RESEARCH_TIMEOUT_MS", minutesToMs(openDeepResearch.timeoutMinutes, 40));
  }
  setIfPresent(updates, "INDUSTRY_RESEARCH_AUTO_APPROVE", normalizeToggle(openDeepResearch.autoApprove, "0"));
}

function normalizeFinancingRadarConfigUpdate(updates, financingRadar = {}) {
  if (!financingRadar || typeof financingRadar !== "object") return;
  setIfPresent(updates, "FINANCING_RADAR_WORKER_ENABLED", financingRadar.enabled);
  if (Object.prototype.hasOwnProperty.call(financingRadar, "intervalHours")) setIfPresent(updates, "FINANCING_RADAR_INTERVAL_MS", hoursToMs(financingRadar.intervalHours, 6));
  if (Object.prototype.hasOwnProperty.call(financingRadar, "runAt")) setIfPresent(updates, "FINANCING_RADAR_RUN_AT", normalizeTimeOfDay(financingRadar.runAt));
  setIfPresent(updates, "FINANCING_RADAR_RUN_ON_START", financingRadar.runOnStart);
  if (Object.prototype.hasOwnProperty.call(financingRadar, "lookbackDays")) setIfPresent(updates, "FINANCING_RADAR_LOOKBACK_DAYS", positiveInt(financingRadar.lookbackDays, 7));
  if (Object.prototype.hasOwnProperty.call(financingRadar, "maxCandidates")) setIfPresent(updates, "FINANCING_RADAR_MAX_CANDIDATES", positiveInt(financingRadar.maxCandidates, 30));
  if (Object.prototype.hasOwnProperty.call(financingRadar, "historyMaxCandidates")) setIfPresent(updates, "FINANCING_RADAR_HISTORY_MAX_CANDIDATES", positiveInt(financingRadar.historyMaxCandidates, 200));
  setIfPresent(updates, "FINANCING_RADAR_AUTO_INGEST_ENABLED", financingRadar.autoIngestEnabled);
  if (Object.prototype.hasOwnProperty.call(financingRadar, "autoIngestMaxPerRun")) setIfPresent(updates, "FINANCING_RADAR_AUTO_INGEST_MAX_PER_RUN", positiveInt(financingRadar.autoIngestMaxPerRun, 1));
  if (Object.prototype.hasOwnProperty.call(financingRadar, "autoIngestMaxAttempts")) {
    const value = String(financingRadar.autoIngestMaxAttempts ?? "").trim();
    if (value && (!Number.isSafeInteger(Number(value)) || Number(value) < 1)) {
      throw new Error("雷达入库尝试预算必须为正整数，或留空使用运行默认值");
    }
    setIfPresent(updates, "FINANCING_RADAR_AUTO_INGEST_MAX_ATTEMPTS", value);
  }
  setIfPresent(updates, "FINANCING_RADAR_AUTO_UPDATE_EXISTING", financingRadar.autoUpdateExisting);
  setIfPresent(updates, "FINANCING_RADAR_FEISHU_NOTIFY_ENABLED", financingRadar.feishuNotifyEnabled);
  if (Object.prototype.hasOwnProperty.call(financingRadar, "searchTimeoutSeconds")) setIfPresent(updates, "FINANCING_RADAR_SEARCH_TIMEOUT_MS", secondsToMs(financingRadar.searchTimeoutSeconds, 30));
}

function normalizeCrawlerConfigUpdate(updates, crawler = {}) {
  if (!crawler || typeof crawler !== "object") return;
  setIfPresent(updates, "SEARCH_ENABLED", crawler.enabled);
  setIfPresent(updates, "STARTUP_SITE_SEARCH_ENABLED", crawler.startupSiteEnabled);
  const toggles = crawler.startupSiteToggles || {};
  for (const site of STARTUP_SITE_CONFIGS) {
    if (Object.prototype.hasOwnProperty.call(toggles, site.id)) setIfPresent(updates, site.envKey, toggles[site.id]);
  }
}

function normalizeChromiumSearchConfigUpdate(updates, config = {}) {
  if (!config || typeof config !== "object") return;
  if (Object.prototype.hasOwnProperty.call(config, "baseUrl")) setIfPresent(updates, "CHROMIUM_SEARCH_BASE_URL", normalizeHttpOrigin(config.baseUrl));
  if (Object.prototype.hasOwnProperty.call(config, "bingBaseUrl")) setIfPresent(updates, "CHROMIUM_SEARCH_BING_BASE_URL", normalizeHttpOrigin(config.bingBaseUrl));
  if (Object.prototype.hasOwnProperty.call(config, "braveBaseUrl")) setIfPresent(updates, "CHROMIUM_SEARCH_BRAVE_BASE_URL", normalizeHttpOrigin(config.braveBaseUrl));
  if (Object.prototype.hasOwnProperty.call(config, "startpageBaseUrl")) setIfPresent(updates, "CHROMIUM_SEARCH_STARTPAGE_BASE_URL", normalizeHttpOrigin(config.startpageBaseUrl));
  if (Object.prototype.hasOwnProperty.call(config, "defaultEngines")) {
    const raw = String(config.defaultEngines || "").trim();
    setIfPresent(updates, "CHROMIUM_SEARCH_DEFAULT_ENGINES", raw ? normalizeChromiumSearchEngines(raw) : "");
  }
  if (Object.prototype.hasOwnProperty.call(config, "engineConfig")) {
    const normalized = normalizeChromiumSearchEngineConfig(config.engineConfig);
    setIfPresent(updates, "CHROMIUM_SEARCH_ENGINE_CONFIG", Object.keys(normalized).length ? JSON.stringify(normalized) : "");
  }
  if (Object.prototype.hasOwnProperty.call(config, "defaultLanguage")) {
    const language = String(config.defaultLanguage || "").trim();
    setIfPresent(updates, "CHROMIUM_SEARCH_DEFAULT_LANGUAGE", language && /^[a-z]{2}-[A-Z]{2}$/.test(language) ? language : "");
  }
  if (Object.prototype.hasOwnProperty.call(config, "defaultCategories")) {
    const raw = String(config.defaultCategories || "").trim();
    setIfPresent(updates, "CHROMIUM_SEARCH_DEFAULT_CATEGORIES", raw ? normalizeChromiumSearchCategories(raw) : "");
  }
  if (Object.prototype.hasOwnProperty.call(config, "timeoutMs")) setIfPresent(updates, "CHROMIUM_SEARCH_TIMEOUT_MS", config.timeoutMs ? clampInt(config.timeoutMs, 15000, 1000, 60000) : "");
  if (Object.prototype.hasOwnProperty.call(config, "maxAttempts")) setIfPresent(updates, "CHROMIUM_SEARCH_MAX_ATTEMPTS", config.maxAttempts ? clampInt(config.maxAttempts, 2, 1, 5) : "");
  if (Object.prototype.hasOwnProperty.call(config, "maxResults")) setIfPresent(updates, "CHROMIUM_SEARCH_MAX_RESULTS", config.maxResults ? clampInt(config.maxResults, 20, 1, 50) : "");
}

function normalizeHttpOrigin(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    return url.origin;
  } catch {
    return "";
  }
}

function normalizeWebSearchConfigUpdate(updates, webSearch = {}) {
  if (!webSearch || typeof webSearch !== "object") return;
  if (Object.prototype.hasOwnProperty.call(webSearch, "enabled")) setIfPresent(updates, "WEB_SEARCH_ENABLED", webSearch.enabled);
  const previousProvider = String(process.env.WEB_SEARCH_PROVIDER || "deepseek").trim().toLowerCase() || "deepseek";
  const provider = String(webSearch.provider || previousProvider || "deepseek").trim().toLowerCase() || "deepseek";
  if (Object.prototype.hasOwnProperty.call(webSearch, "provider")) setIfPresent(updates, "WEB_SEARCH_PROVIDER", provider);
  if (Object.prototype.hasOwnProperty.call(webSearch, "model")) setIfPresent(updates, "WEB_SEARCH_MODEL", webSearch.model);
  if (Object.prototype.hasOwnProperty.call(webSearch, "baseUrl")) setIfPresent(updates, "WEB_SEARCH_BASE_URL", normalizeWebSearchBaseUrl(webSearch.baseUrl, provider));
  if (Object.prototype.hasOwnProperty.call(webSearch, "apiKey")) {
    const currentWebSearchApiKey = String(process.env.WEB_SEARCH_API_KEY || "");
    const submittedApiKey = String(webSearch.apiKey || "").trim();
    if (provider !== previousProvider && provider !== "bocha" && isMaskedSecretValue(submittedApiKey, currentWebSearchApiKey)) {
      setIfPresent(updates, "WEB_SEARCH_API_KEY", "");
    } else {
      const currentApiKey = currentWebSearchApiKey || (provider === "bocha" ? "" : process.env.DEEPSEEK_API_KEY || "");
      const resolvedApiKey = resolveMaskedSecret(submittedApiKey, currentApiKey);
      if (provider !== "bocha" && resolvedApiKey === currentWebSearchApiKey && !submittedApiKey) setIfPresent(updates, "WEB_SEARCH_API_KEY", "");
      else setIfNonEmpty(updates, "WEB_SEARCH_API_KEY", resolvedApiKey);
    }
  }
  if (Object.prototype.hasOwnProperty.call(webSearch, "tool")) setIfPresent(updates, "WEB_SEARCH_TOOL", webSearch.tool || "web_search_20250305");
  if (Object.prototype.hasOwnProperty.call(webSearch, "maxUses")) setIfPresent(updates, "WEB_SEARCH_MAX_USES", webSearch.maxUses);
}

function normalizeModelConfigUpdate(updates, model = {}) {
  if (!model || typeof model !== "object") return;
  const existing = getStoredModelProfiles();
  const byId = new Map(existing.map((item) => [item.id, item]));
  const activeId = String(model.activeId || model.id || process.env.WIKI_ACTIVE_MODEL_ID || "deepseek").trim() || "deepseek";
  const incomingProfiles = Array.isArray(model.profiles) ? model.profiles : [model];
  for (const raw of incomingProfiles) {
    const id = String(raw?.id || activeId).trim();
    if (!id) continue;
    const provider = String(raw?.provider || "").trim();
    const providerFallback = provider ? profilesFindByProvider(Array.from(byId.values()), provider) : null;
    const previous = byId.get(id) || getDefaultModelProfiles().find((item) => item.id === id) || providerFallback || { id };
    const rawApiKey = String(raw.apiKey || "").trim();
    const apiKey = raw.apiKey === undefined || raw.apiKey === null || rawApiKey === "" || rawApiKey === maskSecret(previous.apiKey || "")
      ? previous.apiKey
      : rawApiKey;
    byId.set(id, normalizeModelProfile({ ...previous, ...raw, id, apiKey }, previous));
  }
  const profiles = Array.from(byId.values());
  updates.WIKI_ACTIVE_MODEL_ID = activeId;
  updates.WIKI_QA_MODEL_ID = String(model.qaActiveId || model.agenticQaActiveId || process.env.WIKI_QA_MODEL_ID || activeId).trim() || activeId;
  updates.WIKI_MODEL_PROFILES = JSON.stringify(profiles);
  const active = profiles.find((item) => item.id === activeId) || profiles[0];
  if (active?.provider === "deepseek" || active?.id === "deepseek") {
    setIfPresent(updates, "DEEPSEEK_MODEL", active.model);
    setIfPresent(updates, "DEEPSEEK_BASE_URL", active.baseUrl);
    setIfNonEmpty(updates, "DEEPSEEK_API_KEY", active.apiKey);
  }
}

module.exports = {
  normalizeRuntimeConfigUpdates
};
