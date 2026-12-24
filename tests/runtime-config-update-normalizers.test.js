"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeRuntimeConfigUpdates } = require("../shared/runtime-config/config-update-normalizers.js");

test("runtime config updates normalize worker schedules and bounded values", () => {
  const updates = normalizeRuntimeConfigUpdates({
    backgroundTasks: {
      wikiLintEnabled: "1",
      wikiLintIntervalMinutes: 0,
      subscribedIndustries: "AI，医疗"
    },
    companyProfileV2: {
      mode: "SHADOW",
      remediationEnabled: true,
      maxAttempts: 99,
      maxDeferredCycles: -1
    },
    financingReports: {
      enabled: "1",
      pollMinutes: 0,
      runOnStart: "0",
      weeklyEnabled: "1",
      weeklyRunDay: 9,
      weeklyRunAt: "bad",
      weeklyLookbackDays: 0,
      monthlyEnabled: "1",
      monthlyRunDays: "0,16,40",
      monthlyRunAt: "25:00",
      monthlyLookbackDays: 0,
      semiannualEnabled: "1",
      semiannualRunMonths: "0,7,15",
      semiannualRunDay: 0,
      semiannualRunAt: "bad",
      semiannualLookbackDays: 0
    },
    financingRadar: {
      enabled: "1",
      intervalHours: 0,
      runAt: "bad",
      runOnStart: "0",
      lookbackDays: 0,
      maxCandidates: 0,
      historyMaxCandidates: 0,
      autoIngestEnabled: "1",
      autoIngestMaxPerRun: 99,
      autoUpdateExisting: "0",
      feishuNotifyEnabled: "1",
      searchTimeoutSeconds: 0
    }
  });

  assert.deepEqual(updates, {
    WIKI_LINT_WORKER_ENABLED: "1",
    WIKI_LINT_WORKER_INTERVAL_MS: "600000",
    WIKI_SUBSCRIBED_INDUSTRIES: "AI,医疗",
    COMPANY_PROFILE_V2_MODE: "shadow",
    COMPANY_PROFILE_V2_REMEDIATION_ENABLED: "1",
    COMPANY_PROFILE_V2_REMEDIATION_MAX_ATTEMPTS: "5",
    COMPANY_PROFILE_V2_REMEDIATION_MAX_DEFERRED_CYCLES: "0",
    FINANCING_REPORT_WORKER_ENABLED: "1",
    FINANCING_REPORT_POLL_MS: "1800000",
    FINANCING_REPORT_RUN_ON_START: "0",
    FINANCING_REPORT_WEEKLY_ENABLED: "1",
    FINANCING_REPORT_WEEKLY_RUN_DAY: "6",
    FINANCING_REPORT_WEEKLY_RUN_AT: "09:00",
    FINANCING_REPORT_WEEKLY_LOOKBACK_DAYS: "7",
    FINANCING_REPORT_MONTHLY_ENABLED: "1",
    FINANCING_REPORT_MONTHLY_RUN_DAYS: "1",
    FINANCING_REPORT_MONTHLY_RUN_AT: "25:00",
    FINANCING_REPORT_MONTHLY_LOOKBACK_DAYS: "31",
    FINANCING_REPORT_SEMIANNUAL_ENABLED: "1",
    FINANCING_REPORT_SEMIANNUAL_RUN_MONTHS: "7",
    FINANCING_REPORT_SEMIANNUAL_RUN_DAY: "1",
    FINANCING_REPORT_SEMIANNUAL_RUN_AT: "10:00",
    FINANCING_REPORT_SEMIANNUAL_LOOKBACK_DAYS: "365",
    FINANCING_RADAR_WORKER_ENABLED: "1",
    FINANCING_RADAR_INTERVAL_MS: "21600000",
    FINANCING_RADAR_RUN_AT: "",
    FINANCING_RADAR_RUN_ON_START: "0",
    FINANCING_RADAR_LOOKBACK_DAYS: "7",
    FINANCING_RADAR_MAX_CANDIDATES: "30",
    FINANCING_RADAR_HISTORY_MAX_CANDIDATES: "200",
    FINANCING_RADAR_AUTO_INGEST_ENABLED: "1",
    FINANCING_RADAR_AUTO_INGEST_MAX_PER_RUN: "99",
    FINANCING_RADAR_AUTO_UPDATE_EXISTING: "0",
    FINANCING_RADAR_FEISHU_NOTIFY_ENABLED: "1",
    FINANCING_RADAR_SEARCH_TIMEOUT_MS: "30000"
  });
});

test("company profile v2 runtime config preserves explicit empty env values", () => {
  assert.deepEqual(normalizeRuntimeConfigUpdates({
    companyProfileV2: {
      mode: "",
      remediationEnabled: "",
      maxAttempts: "",
      maxDeferredCycles: ""
    }
  }), {
    COMPANY_PROFILE_V2_MODE: "",
    COMPANY_PROFILE_V2_REMEDIATION_ENABLED: "",
    COMPANY_PROFILE_V2_REMEDIATION_MAX_ATTEMPTS: "",
    COMPANY_PROFILE_V2_REMEDIATION_MAX_DEFERRED_CYCLES: ""
  });

  assert.deepEqual(normalizeRuntimeConfigUpdates({
    companyProfileV2: { mode: "unexpected" }
  }), {
    COMPANY_PROFILE_V2_MODE: "off"
  });
});

test("runtime config updates normalize crawler and deep research values", () => {
  const updates = normalizeRuntimeConfigUpdates({
    crawler: {
      enabled: "1",
      startupSiteEnabled: "1",
      startupSiteToggles: {}
    },
    openDeepResearch: {
      baseUrl: "http://localhost:2024/",
      assistantId: " assistant ",
      model: " model ",
      searchApi: " search ",
      searchEndpoint: " endpoint ",
      timeoutMinutes: 0,
      autoApprove: true
    }
  });

  assert.deepEqual(updates, {
    OPEN_DEEP_RESEARCH_API_URL: "http://localhost:2024",
    OPEN_DEEP_RESEARCH_ASSISTANT_ID: "assistant",
    OPEN_DEEP_RESEARCH_MODEL: "model",
    OPEN_DEEP_RESEARCH_SEARCH_API: "search",
    OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT: "endpoint",
    OPEN_DEEP_RESEARCH_TIMEOUT_MS: "2400000",
    INDUSTRY_RESEARCH_AUTO_APPROVE: "1",
    SEARCH_ENABLED: "1",
    STARTUP_SITE_SEARCH_ENABLED: "1"
  });
});

test("runtime config updates ignore absent and non-object sections", () => {
  assert.deepEqual(normalizeRuntimeConfigUpdates(), {});
  assert.deepEqual(normalizeRuntimeConfigUpdates({
    backgroundTasks: "off",
    companyProfileV2: "off",
    financingReports: "off",
    financingRadar: "off",
    crawler: "off"
  }), {});
});

test("runtime config updates normalize an explicit web search provider", () => {
  assert.deepEqual(normalizeRuntimeConfigUpdates({
    webSearch: {
      enabled: "1",
      provider: "bocha",
      model: "search-x",
      baseUrl: "https://api.bochaai.com/v1/",
      apiKey: "new-key",
      tool: "tool-x",
      maxUses: 7
    }
  }), {
    WEB_SEARCH_ENABLED: "1",
    WEB_SEARCH_PROVIDER: "bocha",
    WEB_SEARCH_MODEL: "search-x",
    WEB_SEARCH_BASE_URL: "https://api.bochaai.com/v1",
    WEB_SEARCH_API_KEY: "new-key",
    WEB_SEARCH_TOOL: "tool-x",
    WEB_SEARCH_MAX_USES: "7"
  });
});

test("runtime config updates merge explicit model profiles and active ids", () => {
  const updates = normalizeRuntimeConfigUpdates({
    model: {
      activeId: "custom",
      qaActiveId: "qa",
      profiles: [
        { id: "custom", provider: "openai", model: "gpt-x", baseUrl: "https://example.test/v1", apiKey: "secret" },
        { id: "qa", provider: "openai", model: "gpt-q", baseUrl: "https://example.test/v1", apiKey: "qa-secret" }
      ]
    }
  });
  const profiles = JSON.parse(updates.WIKI_MODEL_PROFILES);

  assert.equal(updates.WIKI_ACTIVE_MODEL_ID, "custom");
  assert.equal(updates.WIKI_QA_MODEL_ID, "qa");
  assert.deepEqual(profiles.find((item) => item.id === "custom"), {
    id: "custom",
    provider: "openai",
    providerLabel: "其他",
    displayName: "其他",
    baseUrl: "https://example.test/v1/chat/completions",
    model: "gpt-x",
    apiKey: "secret",
    apiFormat: "openai-compatible",
    requiresApiKey: true
  });
  assert.equal(profiles.find((item) => item.id === "qa")?.apiKey, "qa-secret");
});

test("runtime config updates serialize explicit Feishu connections", () => {
  const updates = normalizeRuntimeConfigUpdates({
    feishu: {
      connections: [{
        id: "primary",
        name: "Main",
        enabled: "1",
        appId: "app",
        appSecret: "secret",
        verificationToken: "token",
        subscriptionMode: "webhook",
        defaultCompanyName: "Acme",
        baseUrl: "https://open.feishu.cn"
      }]
    }
  });
  const connections = JSON.parse(updates.WIKI_FEISHU_CONNECTIONS);

  assert.equal(connections.length, 1);
  assert.equal(connections[0].id, "primary");
  assert.equal(updates.FEISHU_ENABLED, "1");
  assert.equal(updates.FEISHU_APP_ID, "app");
  assert.equal(updates.FEISHU_APP_SECRET, "secret");
  assert.equal(updates.FEISHU_VERIFICATION_TOKEN, "token");
  assert.equal(updates.FEISHU_DEFAULT_COMPANY, "Acme");
});

test("runtime config updates cover startup toggles and valid schedule values", () => {
  const updates = normalizeRuntimeConfigUpdates({
    crawler: {
      startupSiteToggles: { "36kr": "1", cyzone: "0", leiphone: true, unknown: "1" }
    },
    backgroundTasks: { subscribedIndustries: ["AI", "医疗", "AI"] },
    financingReports: {
      weeklyRunAt: "08:15",
      monthlyRunAt: "09:45",
      semiannualRunAt: "10:30",
      monthlyRunDays: [1, 16, 16],
      semiannualRunMonths: [1, 7]
    },
    financingRadar: { runAt: "06:30", intervalHours: 12, lookbackDays: 14, maxCandidates: 50, searchTimeoutSeconds: 45 }
  });
  assert.equal(updates.STARTUP_SITE_36KR_ENABLED, "1");
  assert.equal(updates.STARTUP_SITE_CYZONE_ENABLED, "0");
  assert.equal(updates.STARTUP_SITE_LEIPHONE_ENABLED, "true");
  assert.equal(updates.WIKI_SUBSCRIBED_INDUSTRIES, "AI,医疗");
  assert.equal(updates.FINANCING_REPORT_WEEKLY_RUN_AT, "08:15");
  assert.equal(updates.FINANCING_REPORT_MONTHLY_RUN_AT, "09:45");
  assert.equal(updates.FINANCING_REPORT_SEMIANNUAL_RUN_AT, "10:30");
  assert.equal(updates.FINANCING_RADAR_RUN_AT, "06:30");
  assert.equal(updates.FINANCING_RADAR_INTERVAL_MS, String(12 * 60 * 60 * 1000));
});

test("runtime config updates accept empty Feishu forms and filter blank connections", () => {
  let updates = normalizeRuntimeConfigUpdates({ feishu: {} });
  assert.equal(JSON.parse(updates.WIKI_FEISHU_CONNECTIONS).length, 1);
  assert.equal(updates.FEISHU_ENABLED, "0");
  assert.equal(updates.FEISHU_BASE_URL, "https://open.feishu.cn");

  updates = normalizeRuntimeConfigUpdates({
    feishu: { connections: [{ name: "Backup", enabled: false, appId: " backup " }] }
  });
  const connections = JSON.parse(updates.WIKI_FEISHU_CONNECTIONS);
  assert.equal(connections.length, 1);
  assert.equal(connections[0].name, "Backup");
  assert.equal(connections[0].appId, "backup");
  assert.equal(updates.FEISHU_APP_ID, "backup");
});

test("runtime config web search covers defaults, empty secrets and optional fields", () => {
  const updates = normalizeRuntimeConfigUpdates({
    webSearch: {
      enabled: false,
      provider: "deepseek",
      model: "",
      baseUrl: "",
      apiKey: "",
      tool: "",
      maxUses: 0
    }
  });
  assert.equal(updates.WEB_SEARCH_ENABLED, "false");
  assert.equal(updates.WEB_SEARCH_PROVIDER, "deepseek");
  assert.equal(updates.WEB_SEARCH_MODEL, "");
  assert.equal(updates.WEB_SEARCH_TOOL, "web_search_20250305");
  assert.equal(updates.WEB_SEARCH_MAX_USES, "0");
  assert.equal(typeof updates.WEB_SEARCH_BASE_URL, "string");

  const omitted = normalizeRuntimeConfigUpdates({ webSearch: {} });
  assert.deepEqual(omitted, {});
});

test("runtime config model profiles cover id and provider fallbacks", () => {
  const updates = normalizeRuntimeConfigUpdates({
    model: {
      id: "deepseek",
      agenticQaActiveId: "",
      profiles: [
        { id: "deepseek", provider: "deepseek", model: "deepseek-chat", apiKey: null },
        { id: "alternate", provider: "deepseek", model: "deepseek-flash", apiKey: "" },
        {}
      ]
    }
  });
  const profiles = JSON.parse(updates.WIKI_MODEL_PROFILES);
  assert.equal(updates.WIKI_ACTIVE_MODEL_ID, "deepseek");
  assert.equal(updates.WIKI_QA_MODEL_ID, "deepseek");
  assert.equal(profiles.find(({ id }) => id === "deepseek").model, "deepseek-v4-flash");
  assert.equal(profiles.find(({ id }) => id === "alternate").provider, "deepseek");
  assert.equal(profiles.find(({ id }) => id === "alternate").model, "deepseek-flash");
  assert.equal(updates.DEEPSEEK_MODEL, "deepseek-v4-flash");

  assert.deepEqual(normalizeRuntimeConfigUpdates({ model: "invalid", openDeepResearch: "invalid", crawler: "invalid" }), {});
});

test("radar attempt budget accepts explicit integers and preserves an empty editable value", () => {
  assert.equal(normalizeRuntimeConfigUpdates({ financingRadar: { autoIngestMaxAttempts: "5" } }).FINANCING_RADAR_AUTO_INGEST_MAX_ATTEMPTS, "5");
  assert.equal(normalizeRuntimeConfigUpdates({ financingRadar: { autoIngestMaxAttempts: "" } }).FINANCING_RADAR_AUTO_INGEST_MAX_ATTEMPTS, "");
  assert.throws(() => normalizeRuntimeConfigUpdates({ financingRadar: { autoIngestMaxAttempts: "invalid" } }), /正整数/);
});
