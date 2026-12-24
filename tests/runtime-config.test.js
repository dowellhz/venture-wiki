const { testEnv } = require("./helpers/env.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, readFile, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");

test("pipeline recovery runtime budgets are bounded without changing editable settings", () => {
  const { getPipelineRecoveryConfig } = require("../shared/runtime-config.js");
  assert.deepEqual(getPipelineRecoveryConfig({}), { maxAttempts: 2, maxDurationMs: 1800000, retentionMs: 30 * 86400000 });
  assert.deepEqual(getPipelineRecoveryConfig({ PIPELINE_RECOVERY_MAX_ATTEMPTS: "99",
    PIPELINE_RECOVERY_MAX_DURATION_MS: "invalid", PIPELINE_RECOVERY_RETENTION_DAYS: "1" }),
  { maxAttempts: 5, maxDurationMs: 1800000, retentionMs: 86400000 });
});
const {
  getCrawlerConfig,
  getEnglishCompanyCrawlerConfig,
  getUsCompanyRadarCrawlerConfig,
  getOpenDeepResearchConfig,
  getEditableCompanyProfileV2Config,
  getFinancingReportWorkerConfig,
  getWebSearchConfig,
  maskSecret,
  applyRuntimeEnvValues,
  checkRuntimeConfigConsistency,
  ensureRuntimeEnvDefault,
  loadEnvFile,
  setRuntimeEnvValue,
  updateRuntimeEnvConfig
} = require("../shared/runtime-config.js");

function snapshotEnv(keys = []) {
  return Object.fromEntries(keys.map((key) => [key, testEnv[key]]));
}

function restoreEnv(snapshot = {}) {
  for (const [key, value] of Object.entries(snapshot)) {
    if (value === undefined) delete testEnv[key];
    else testEnv[key] = value;
  }
}

test("runtime env mutation helpers centralize writes and defaults", () => {
  const previous = snapshotEnv([
    "RUNTIME_CONFIG_TEST_VALUE",
    "RUNTIME_CONFIG_TEST_DEFAULT",
    "RUNTIME_CONFIG_TEST_EXISTING"
  ]);
  try {
    setRuntimeEnvValue("RUNTIME_CONFIG_TEST_VALUE", "direct");
    assert.equal(testEnv.RUNTIME_CONFIG_TEST_VALUE, "direct");

    applyRuntimeEnvValues(new Map([["RUNTIME_CONFIG_TEST_VALUE", "mapped"]]));
    assert.equal(testEnv.RUNTIME_CONFIG_TEST_VALUE, "mapped");

    ensureRuntimeEnvDefault("RUNTIME_CONFIG_TEST_DEFAULT", "fallback");
    assert.equal(testEnv.RUNTIME_CONFIG_TEST_DEFAULT, "fallback");

    setRuntimeEnvValue("RUNTIME_CONFIG_TEST_EXISTING", "kept");
    ensureRuntimeEnvDefault("RUNTIME_CONFIG_TEST_EXISTING", "ignored");
    assert.equal(testEnv.RUNTIME_CONFIG_TEST_EXISTING, "kept");
  } finally {
    restoreEnv(previous);
  }
});

test("loadEnvFile can override process env for long-running workers", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "enterprise-wiki-env-override-"));
  const envFile = path.join(dir, ".env");
  const previous = snapshotEnv(["WEB_SEARCH_ENABLED"]);
  try {
    testEnv.WEB_SEARCH_ENABLED = "0";
    await writeFile(envFile, "WEB_SEARCH_ENABLED=1\n", "utf-8");

    await loadEnvFile(envFile);
    assert.equal(testEnv.WEB_SEARCH_ENABLED, "0");

    await loadEnvFile(envFile, { override: true });
    assert.equal(testEnv.WEB_SEARCH_ENABLED, "1");
  } finally {
    restoreEnv(previous);
  }
});

test("runtime search config preserves disabled toggles after save", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "enterprise-wiki-runtime-"));
  const envFile = path.join(dir, ".env");
  const previous = snapshotEnv([
    "SEARCH_ENABLED",
    "STARTUP_SITE_SEARCH_ENABLED",
    "WEB_SEARCH_ENABLED",
    "WEB_SEARCH_PROVIDER",
    "WEB_SEARCH_BASE_URL",
    "WEB_SEARCH_MAX_USES"
  ]);
  try {
    await updateRuntimeEnvConfig(envFile, {
      crawler: {
        enabled: "0",
        startupSiteEnabled: "0",
        startupSiteToggles: { "36kr": "0", cyzone: "0" }
      },
      webSearch: {
        enabled: "0",
        provider: "bocha",
        baseUrl: "https://api.bochaai.com/v1/web-search",
        maxUses: "10"
      }
    });

    const content = await readFile(envFile, "utf-8");
    assert.match(content, /SEARCH_ENABLED=0/);
    assert.match(content, /STARTUP_SITE_SEARCH_ENABLED=0/);
    assert.match(content, /WEB_SEARCH_ENABLED=0/);
    assert.equal(getCrawlerConfig().enabled, "0");
    assert.equal(getCrawlerConfig().provider, "chromium");
    assert.equal(getWebSearchConfig().enabled, "0");
    assert.equal(getWebSearchConfig().provider, "bocha");
  } finally {
    restoreEnv(previous);
  }
});

test("runtime web search provider switch resets legacy search URLs for DeepSeek", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "enterprise-wiki-web-search-provider-"));
  const envFile = path.join(dir, ".env");
  const previous = snapshotEnv([
    "WEB_SEARCH_PROVIDER",
    "WEB_SEARCH_BASE_URL"
  ]);
  try {
    testEnv.WEB_SEARCH_PROVIDER = "bocha";
    testEnv.WEB_SEARCH_BASE_URL = "https://api.bochaai.com/v1/web-search";

    await updateRuntimeEnvConfig(envFile, {
      webSearch: {
        provider: "deepseek",
        baseUrl: "https://api.bochaai.com/v1/web-search"
      }
    });

    assert.equal(getWebSearchConfig().provider, "deepseek");
    assert.equal(getWebSearchConfig().baseUrl, "https://api.deepseek.com/anthropic/v1/messages");
    const content = await readFile(envFile, "utf-8");
    assert.match(content, /WEB_SEARCH_PROVIDER=deepseek/);
    assert.match(content, /WEB_SEARCH_BASE_URL=https:\/\/api\.deepseek\.com\/anthropic\/v1\/messages/);

    await updateRuntimeEnvConfig(envFile, {
      webSearch: {
        provider: "deepseek",
        baseUrl: "https://api.deepseek.com/v1/web-search"
      }
    });
    assert.equal(getWebSearchConfig().baseUrl, "https://api.deepseek.com/anthropic/v1/messages");
  } finally {
    restoreEnv(previous);
  }
});

test("runtime web search provider switch drops masked Bocha key for DeepSeek", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "enterprise-wiki-web-search-key-switch-"));
  const envFile = path.join(dir, ".env");
  const previous = snapshotEnv([
    "WEB_SEARCH_API_KEY",
    "WEB_SEARCH_PROVIDER",
    "DEEPSEEK_API_KEY"
  ]);
  try {
    testEnv.WEB_SEARCH_API_KEY = "fixture-bocha-credential";
    testEnv.WEB_SEARCH_PROVIDER = "bocha";
    testEnv.DEEPSEEK_API_KEY = "sk-deepseek-valid";

    await updateRuntimeEnvConfig(envFile, {
      webSearch: {
        provider: "deepseek",
        apiKey: maskSecret(testEnv.WEB_SEARCH_API_KEY)
      }
    });

    const content = await readFile(envFile, "utf-8");
    assert.match(content, /^WEB_SEARCH_API_KEY=$/m);
    assert.equal(getWebSearchConfig().provider, "deepseek");
    assert.equal(getWebSearchConfig().apiKeyConfigured, true);
  } finally {
    restoreEnv(previous);
  }
});

test("runtime financing report worker config can be saved", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "enterprise-wiki-financing-report-"));
  const envFile = path.join(dir, ".env");
  const previous = snapshotEnv([
    "FINANCING_REPORT_WORKER_ENABLED",
    "FINANCING_REPORT_POLL_MS",
    "FINANCING_REPORT_RUN_ON_START",
    "FINANCING_REPORT_WEEKLY_RUN_DAY",
    "FINANCING_REPORT_WEEKLY_RUN_AT",
    "FINANCING_REPORT_MONTHLY_RUN_DAYS",
    "FINANCING_REPORT_SEMIANNUAL_RUN_MONTHS"
  ]);
  try {
    await updateRuntimeEnvConfig(envFile, {
      financingReports: {
        enabled: "1",
        pollMinutes: "15",
        runOnStart: "1",
        weeklyEnabled: "1",
        weeklyRunDay: "5",
        weeklyRunAt: "08:45",
        weeklyLookbackDays: "7",
        monthlyEnabled: "1",
        monthlyRunDays: "1,16,40",
        monthlyRunAt: "09:15",
        monthlyLookbackDays: "31",
        semiannualEnabled: "1",
        semiannualRunMonths: "1,7,13",
        semiannualRunDay: "1",
        semiannualRunAt: "10:15",
        semiannualLookbackDays: "365"
      }
    });

    const content = await readFile(envFile, "utf-8");
    assert.match(content, /FINANCING_REPORT_WORKER_ENABLED=1/);
    assert.match(content, /FINANCING_REPORT_POLL_MS=900000/);
    assert.match(content, /FINANCING_REPORT_RUN_ON_START=1/);
    assert.match(content, /FINANCING_REPORT_WEEKLY_RUN_DAY=5/);
    assert.match(content, /FINANCING_REPORT_WEEKLY_RUN_AT=08:45/);
    assert.match(content, /FINANCING_REPORT_MONTHLY_RUN_DAYS="?1"?/);
    assert.match(content, /FINANCING_REPORT_SEMIANNUAL_RUN_MONTHS="?1,7"?/);
    const config = getFinancingReportWorkerConfig();
    assert.equal(config.enabled, "1");
    assert.equal(config.pollMinutes, "15");
    assert.equal(config.runOnStart, "1");
    assert.equal(config.monthlyRunDays, "1");
  } finally {
    restoreEnv(previous);
  }
});

test("runtime company profile v2 config saves only explicit env values", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "enterprise-wiki-company-profile-v2-"));
  const envFile = path.join(dir, ".env");
  const keys = [
    "COMPANY_PROFILE_V2_MODE",
    "COMPANY_PROFILE_V2_REMEDIATION_ENABLED",
    "COMPANY_PROFILE_V2_REMEDIATION_MAX_ATTEMPTS",
    "COMPANY_PROFILE_V2_REMEDIATION_MAX_DEFERRED_CYCLES"
  ];
  const previous = snapshotEnv(keys);
  try {
    await updateRuntimeEnvConfig(envFile, {
      companyProfileV2: {
        mode: "shadow",
        remediationEnabled: "",
        maxAttempts: "",
        maxDeferredCycles: "6"
      }
    });

    const content = await readFile(envFile, "utf-8");
    assert.match(content, /^COMPANY_PROFILE_V2_MODE=shadow$/m);
    assert.match(content, /^COMPANY_PROFILE_V2_REMEDIATION_ENABLED=$/m);
    assert.match(content, /^COMPANY_PROFILE_V2_REMEDIATION_MAX_ATTEMPTS=$/m);
    assert.match(content, /^COMPANY_PROFILE_V2_REMEDIATION_MAX_DEFERRED_CYCLES=6$/m);
    assert.deepEqual(getEditableCompanyProfileV2Config(), {
      mode: "shadow",
      remediationEnabled: "",
      maxAttempts: "",
      maxDeferredCycles: "6",
      effectiveMode: "shadow",
      effectiveRemediationEnabled: false
    });
  } finally {
    restoreEnv(previous);
  }
});

test("runtime config consistency includes company profile v2 env values", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "enterprise-wiki-company-profile-consistency-"));
  const envFile = path.join(dir, ".env");
  const keys = [
    "COMPANY_PROFILE_V2_MODE",
    "COMPANY_PROFILE_V2_REMEDIATION_ENABLED",
    "COMPANY_PROFILE_V2_REMEDIATION_MAX_ATTEMPTS",
    "COMPANY_PROFILE_V2_REMEDIATION_MAX_DEFERRED_CYCLES"
  ];
  const previous = snapshotEnv(keys);
  try {
    testEnv.COMPANY_PROFILE_V2_MODE = "shadow";
    testEnv.COMPANY_PROFILE_V2_REMEDIATION_ENABLED = "0";
    testEnv.COMPANY_PROFILE_V2_REMEDIATION_MAX_ATTEMPTS = "4";
    testEnv.COMPANY_PROFILE_V2_REMEDIATION_MAX_DEFERRED_CYCLES = "6";
    await writeFile(envFile, [
      "COMPANY_PROFILE_V2_MODE=shadow",
      "COMPANY_PROFILE_V2_REMEDIATION_ENABLED=0",
      "COMPANY_PROFILE_V2_REMEDIATION_MAX_ATTEMPTS=4",
      "COMPANY_PROFILE_V2_REMEDIATION_MAX_DEFERRED_CYCLES=6"
    ].join("\n"), "utf-8");

    const aligned = await checkRuntimeConfigConsistency(envFile);
    assert.deepEqual(
      aligned.issues.filter((issue) => keys.includes(issue.key)),
      []
    );
    assert.equal(aligned.file.companyProfileV2.mode, "shadow");
    assert.equal(aligned.runtime.companyProfileV2.effectiveMode, "shadow");

    testEnv.COMPANY_PROFILE_V2_MODE = "write";
    const drifted = await checkRuntimeConfigConsistency(envFile);
    assert.deepEqual(
      drifted.issues.filter((issue) => keys.includes(issue.key)).map((issue) => issue.key),
      ["COMPANY_PROFILE_V2_MODE"]
    );
  } finally {
    restoreEnv(previous);
  }
});

test("US company radar search remains isolated from Chromium Search", () => {
  const previous = snapshotEnv([
    "CHROMIUM_SEARCH_BASE_URL",
    "US_COMPANY_RADAR_SEARCH_DEBUG",
    "US_COMPANY_RADAR_SEARCH_LANGUAGE",
    "US_COMPANY_RADAR_SEARCH_CATEGORIES"
  ]);
  try {
    testEnv.US_COMPANY_RADAR_SEARCH_DEBUG = "1";
    delete testEnv.US_COMPANY_RADAR_SEARCH_LANGUAGE;
    delete testEnv.US_COMPANY_RADAR_SEARCH_CATEGORIES;
    testEnv.CHROMIUM_SEARCH_BASE_URL = "http://127.0.0.1:8090";
    const config = getUsCompanyRadarCrawlerConfig();
    assert.equal(config.provider, "BingDirect");
    assert.equal(Object.hasOwn(config, "chromiumSearchBaseUrl"), false);
    assert.equal(config.directBingBaseUrl, "https://www.bing.com");
    assert.deepEqual(config.directBingBaseUrls, ["https://www.bing.com", "https://cn.bing.com"]);
    assert.equal(config.searchLanguage, "en-US");
    assert.equal(config.searchCategories, "general,news");
    assert.equal(config.debugSearch, "1");
    assert.equal(getCrawlerConfig().chromiumSearchBaseUrl, "http://127.0.0.1:8090");
  } finally {
    restoreEnv(previous);
  }
});

test("English company ingest Bing config is isolated from Chromium and US radar", () => {
  const previous = snapshotEnv([
    "SEARCH_ENABLED",
    "CHROMIUM_SEARCH_BASE_URL",
    "COMPANY_ENGLISH_SEARCH_ENABLED",
    "COMPANY_ENGLISH_DIRECT_BING_BASE_URL",
    "COMPANY_ENGLISH_DIRECT_BING_BASE_URLS",
    "US_COMPANY_RADAR_DIRECT_BING_BASE_URL"
  ]);
  try {
    testEnv.SEARCH_ENABLED = "1";
    testEnv.CHROMIUM_SEARCH_BASE_URL = "http://chromium-search.test:8090";
    testEnv.COMPANY_ENGLISH_SEARCH_ENABLED = "1";
    testEnv.COMPANY_ENGLISH_DIRECT_BING_BASE_URL = "https://english-search.test";
    testEnv.COMPANY_ENGLISH_DIRECT_BING_BASE_URLS = "https://english-fallback.test";
    testEnv.US_COMPANY_RADAR_DIRECT_BING_BASE_URL = "https://us-search.test";

    const generic = getCrawlerConfig();
    const english = getEnglishCompanyCrawlerConfig();
    const usRadar = getUsCompanyRadarCrawlerConfig();

    assert.equal(generic.provider, "chromium");
    assert.equal(generic.chromiumSearchBaseUrl, "http://chromium-search.test:8090");
    assert.equal(english.provider, "BingDirect");
    assert.equal(english.scope, "company_ingest_english");
    assert.equal(english.startupSiteEnabled, "0");
    assert.deepEqual(english.directBingBaseUrls, [
      "https://english-search.test",
      "https://english-fallback.test",
      "https://cn.bing.com"
    ]);
    assert.equal(usRadar.directBingBaseUrl, "https://us-search.test");
    assert.equal(english.directBingBaseUrls.some(value => value === "https://us-search.test"), false);
  } finally {
    restoreEnv(previous);
  }
});

test("runtime open deep research config can be saved", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "enterprise-wiki-open-deep-research-"));
  const envFile = path.join(dir, ".env");
  const previous = snapshotEnv([
    "OPEN_DEEP_RESEARCH_API_URL",
    "OPEN_DEEP_RESEARCH_ASSISTANT_ID",
    "OPEN_DEEP_RESEARCH_MODEL",
    "OPEN_DEEP_RESEARCH_SEARCH_API",
    "OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT",
    "OPEN_DEEP_RESEARCH_TIMEOUT_MS",
    "INDUSTRY_RESEARCH_AUTO_APPROVE"
  ]);
  try {
    await updateRuntimeEnvConfig(envFile, {
      openDeepResearch: {
        baseUrl: "http://127.0.0.1:2024/",
        assistantId: "industry_research",
        model: "deepseek:deepseek-chat",
        searchApi: "wiki",
        searchEndpoint: "https://wiki.example/api/odr/search",
        timeoutMinutes: "45",
        autoApprove: "1"
      }
    });

    const content = await readFile(envFile, "utf-8");
    assert.match(content, /OPEN_DEEP_RESEARCH_API_URL=http:\/\/127\.0\.0\.1:2024/);
    assert.match(content, /OPEN_DEEP_RESEARCH_ASSISTANT_ID=industry_research/);
    assert.match(content, /OPEN_DEEP_RESEARCH_MODEL=deepseek:deepseek-chat/);
    assert.match(content, /OPEN_DEEP_RESEARCH_SEARCH_API=wiki/);
    assert.match(content, /OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT=https:\/\/wiki\.example\/api\/odr\/search/);
    assert.match(content, /OPEN_DEEP_RESEARCH_TIMEOUT_MS=2700000/);
    assert.match(content, /INDUSTRY_RESEARCH_AUTO_APPROVE=1/);
    const config = getOpenDeepResearchConfig();
    assert.equal(config.baseUrl, "http://127.0.0.1:2024");
    assert.equal(config.assistantId, "industry_research");
    assert.equal(config.model, "deepseek:deepseek-chat");
    assert.equal(config.searchApi, "wiki");
    assert.equal(config.searchEndpoint, "https://wiki.example/api/odr/search");
    assert.equal(config.timeoutMinutes, "45");
    assert.equal(config.autoApprove, "1");
  } finally {
    restoreEnv(previous);
  }
});
