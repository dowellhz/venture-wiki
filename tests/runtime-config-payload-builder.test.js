const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/runtime-config-payload-builder.js");

test("runtime config payload builder builds model and search payloads", () => {
  const values = {
    "#runtimeMainModelSelect": "deepseek",
    "#runtimeQaModelSelect": "openai",
    "#runtimeMainModelNameSelect": "deepseek-chat",
    "#runtimeQaModelNameSelect": "gpt-5-mini",
    "#runtimeMainBaseUrlInput": "https://deepseek.test",
    "#runtimeQaBaseUrlInput": "https://openai.test",
    "#runtimeSearchEnabledInput": "1",
    "#runtimeStartupSiteSearchEnabledInput": "1",
    "#runtimeChromiumSearchBaseUrlInput": "http://127.0.0.1:8090",
    "#runtimeChromiumSearchBingBaseUrlInput": "https://www.bing.com",
    "#runtimeChromiumSearchBraveBaseUrlInput": "https://search.brave.com",
    "#runtimeChromiumSearchStartpageBaseUrlInput": "https://www.startpage.com",
    "#runtimeChromiumSearchEnginesInput": "bing,brave",
    "#runtimeChromiumSearchLanguageInput": "en-US",
    "#runtimeChromiumSearchCategoriesInput": "general,news",
    "#runtimeChromiumSearchTimeoutInput": "12000",
    "#runtimeChromiumSearchAttemptsInput": "2",
    "#runtimeChromiumSearchResultsInput": "12",
    "#runtimeDeepseekWebSearchEnabledInput": "1",
    "#runtimeWebSearchProviderInput": "deepseek",
    "#runtimeWebSearchModelInput": "deepseek-chat",
    "#runtimeWebSearchBaseUrlInput": "https://deepseek.test/anthropic/v1/messages",
    "#runtimeWebSearchToolInput": "",
    "#runtimeWebSearchMaxUsesInput": "",
    "#runtimeOpenDeepResearchBaseUrlInput": "https://research.test",
    "#runtimeOpenDeepResearchAssistantInput": "assistant_1",
    "#runtimeOpenDeepResearchModelInput": "gpt-5",
    "#runtimeOpenDeepResearchSearchApiInput": "bing",
    "#runtimeOpenDeepResearchSearchEndpointInput": "https://search.test",
    "#runtimeOpenDeepResearchTimeoutInput": "",
    "#runtimeIndustryResearchAutoApproveInput": "1"
  };
  const builder = create({
    getRuntimeConfig: () => ({ model: { profiles: [{ id: "deepseek-main", provider: "deepseek" }] } }),
    runtimeConfigFormView: {
      readInputValue: (selector) => values[selector] || "",
      readSecretInputValue: (selector) => selector.includes("Qa") ? "qa-key" : "main-key",
      readStartupSiteToggles: () => ({ cyzone: "0" }),
      readFeishuConnectionForms: () => []
    }
  });

  const model = builder.buildRuntimeConfigPayload("model").model;
  assert.equal(model.activeId, "deepseek-main");
  assert.equal(model.qaActiveId, "openai-qa");
  assert.equal(model.profiles.find((profile) => profile.id === "openai-qa").apiKey, "qa-key");

  const search = builder.buildRuntimeConfigPayload("search");
  assert.equal(search.crawler.enabled, "1");
  assert.equal(search.crawler.startupSiteEnabled, "1");
  assert.deepEqual(search.chromiumSearch, {
    baseUrl: "http://127.0.0.1:8090",
    bingBaseUrl: "https://www.bing.com",
    braveBaseUrl: "https://search.brave.com",
    startpageBaseUrl: "https://www.startpage.com",
    defaultEngines: "bing,brave",
    engineConfig: {},
    defaultLanguage: "en-US",
    defaultCategories: "general,news",
    timeoutMs: "12000",
    maxAttempts: "2",
    maxResults: "12"
  });
  assert.equal(search.webSearch.tool, "web_search_20250305");
  assert.equal(search.openDeepResearch.timeoutMinutes, "40");
});

test("runtime config payload builder applies optimistic secret masks and startup toggles", () => {
  let runtimeConfig = {
    crawler: { startupSites: [{ id: "cyzone", enabled: "1" }] },
    webSearch: { apiKeyConfigured: false, apiKeyMask: "" }
  };
  const builder = create({
    getRuntimeConfig: () => runtimeConfig,
    setRuntimeConfig: (next) => { runtimeConfig = next; },
    runtimeConfigFormView: {}
  });

  builder.applyOptimisticRuntimeConfig({
    crawler: { startupSiteToggles: { cyzone: "0" } },
    webSearch: { apiKey: "new-key" }
  });

  assert.equal(runtimeConfig.crawler.startupSites[0].enabled, "0");
  assert.equal(runtimeConfig.webSearch.apiKeyConfigured, true);
  assert.equal(runtimeConfig.webSearch.apiKeyMask, "已更新");
});

test("runtime config payload builder keeps company profile v2 values explicit", () => {
  const values = {
    "#runtimeCompanyProfileV2ModeInput": "shadow",
    "#runtimeCompanyProfileV2RemediationEnabledInput": "",
    "#runtimeCompanyProfileV2MaxAttemptsInput": "",
    "#runtimeCompanyProfileV2MaxDeferredCyclesInput": "4"
  };
  let runtimeConfig = {
    companyProfileV2: {
      mode: "",
      remediationEnabled: "",
      maxAttempts: "",
      maxDeferredCycles: "",
      effectiveMode: "off",
      effectiveRemediationEnabled: false
    }
  };
  const builder = create({
    getRuntimeConfig: () => runtimeConfig,
    setRuntimeConfig: (next) => { runtimeConfig = next; },
    runtimeConfigFormView: {
      readInputValue: (selector) => values[selector] || ""
    }
  });

  const payload = builder.buildRuntimeConfigPayload("backgroundTasks");
  assert.deepEqual(payload.companyProfileV2, {
    mode: "shadow",
    remediationEnabled: "",
    maxAttempts: "",
    maxDeferredCycles: "4"
  });

  builder.applyOptimisticRuntimeConfig(payload);
  assert.equal(runtimeConfig.companyProfileV2.mode, "shadow");
  assert.equal(runtimeConfig.companyProfileV2.maxAttempts, "");
});
