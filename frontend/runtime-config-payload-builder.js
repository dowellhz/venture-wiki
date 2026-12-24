(function initRuntimeConfigPayloadBuilder(global) {
  function create({
    runtimeConfigFormView,
    getRuntimeConfig = () => ({}),
    setRuntimeConfig = () => {}
  } = {}) {
    function buildRuntimeConfigPayload(normalizedScope = "all") {
      const runtimeConfig = getRuntimeConfig();
      const payload = { actor: "前端配置页" };
      if (normalizedScope === "model" || normalizedScope === "all") {
        const profiles = Array.isArray(runtimeConfig?.model?.profiles) ? runtimeConfig.model.profiles : [];
        const mainProvider = runtimeConfigFormView.readInputValue("#runtimeMainModelSelect") || "deepseek";
        const qaProvider = runtimeConfigFormView.readInputValue("#runtimeQaModelSelect") || mainProvider;
        const mainId = `${mainProvider}-main`;
        const qaId = `${qaProvider}-qa`;
        const profilesById = new Map(profiles.map((profile) => [profile.id, profile]));
        const mainBase = profilesById.get(mainId) || profiles.find((profile) => (profile.provider || profile.id) === mainProvider) || {};
        const qaBase = profilesById.get(qaId) || profiles.find((profile) => (profile.provider || profile.id) === qaProvider) || mainBase || {};
        const nextProfiles = profiles.filter((profile) => profile.id !== mainId && profile.id !== qaId);
        nextProfiles.push({
          ...mainBase,
          id: mainId,
          provider: mainProvider,
          model: runtimeConfigFormView.readInputValue("#runtimeMainModelNameSelect"),
          baseUrl: runtimeConfigFormView.readInputValue("#runtimeMainBaseUrlInput"),
          apiKey: runtimeConfigFormView.readSecretInputValue("#runtimeMainSecretInput")
        });
        nextProfiles.push({
          ...qaBase,
          id: qaId,
          provider: qaProvider,
          model: runtimeConfigFormView.readInputValue("#runtimeQaModelNameSelect"),
          baseUrl: runtimeConfigFormView.readInputValue("#runtimeQaBaseUrlInput"),
          apiKey: runtimeConfigFormView.readSecretInputValue("#runtimeQaSecretInput")
        });
        payload.model = {
          activeId: mainId,
          qaActiveId: qaId,
          profiles: nextProfiles
        };
      }
      if (normalizedScope === "feishu" || normalizedScope === "all") {
        payload.feishu = { connections: runtimeConfigFormView.readFeishuConnectionForms() };
      }
      if (normalizedScope === "webSearch" || normalizedScope === "all") {
        payload.webSearch = {
          provider: runtimeConfigFormView.readInputValue("#runtimeWebSearchProviderInput") || "deepseek",
          model: runtimeConfigFormView.readInputValue("#runtimeWebSearchModelInput"),
          baseUrl: runtimeConfigFormView.readInputValue("#runtimeWebSearchBaseUrlInput"),
          apiKey: runtimeConfigFormView.readSecretInputValue("#runtimeWebSearchSecretInput"),
          tool: runtimeConfigFormView.readInputValue("#runtimeWebSearchToolInput") || "web_search_20250305",
          maxUses: runtimeConfigFormView.readInputValue("#runtimeWebSearchMaxUsesInput") || "1"
        };
      }
      if (normalizedScope === "search" || normalizedScope === "all") {
        payload.crawler = {
          enabled: runtimeConfigFormView.readInputValue("#runtimeSearchEnabledInput"),
          startupSiteEnabled: runtimeConfigFormView.readInputValue("#runtimeStartupSiteSearchEnabledInput"),
          startupSiteToggles: runtimeConfigFormView.readStartupSiteToggles()
        };
        payload.chromiumSearch = {
          baseUrl: runtimeConfigFormView.readInputValue("#runtimeChromiumSearchBaseUrlInput"),
          bingBaseUrl: runtimeConfigFormView.readInputValue("#runtimeChromiumSearchBingBaseUrlInput"),
          braveBaseUrl: runtimeConfigFormView.readInputValue("#runtimeChromiumSearchBraveBaseUrlInput"),
          startpageBaseUrl: runtimeConfigFormView.readInputValue("#runtimeChromiumSearchStartpageBaseUrlInput"),
          defaultEngines: runtimeConfigFormView.readInputValue("#runtimeChromiumSearchEnginesInput"),
          engineConfig: readChromiumEngineConfig(runtimeConfigFormView),
          defaultLanguage: runtimeConfigFormView.readInputValue("#runtimeChromiumSearchLanguageInput"),
          defaultCategories: runtimeConfigFormView.readInputValue("#runtimeChromiumSearchCategoriesInput"),
          timeoutMs: runtimeConfigFormView.readInputValue("#runtimeChromiumSearchTimeoutInput"),
          maxAttempts: runtimeConfigFormView.readInputValue("#runtimeChromiumSearchAttemptsInput"),
          maxResults: runtimeConfigFormView.readInputValue("#runtimeChromiumSearchResultsInput")
        };
        payload.webSearch = {
          ...(payload.webSearch || {}),
          enabled: runtimeConfigFormView.readInputValue("#runtimeDeepseekWebSearchEnabledInput"),
          provider: runtimeConfigFormView.readInputValue("#runtimeWebSearchProviderInput") || "deepseek",
          model: runtimeConfigFormView.readInputValue("#runtimeWebSearchModelInput"),
          baseUrl: runtimeConfigFormView.readInputValue("#runtimeWebSearchBaseUrlInput"),
          apiKey: runtimeConfigFormView.readSecretInputValue("#runtimeWebSearchSecretInput"),
          tool: runtimeConfigFormView.readInputValue("#runtimeWebSearchToolInput") || "web_search_20250305",
          maxUses: runtimeConfigFormView.readInputValue("#runtimeWebSearchMaxUsesInput") || "1"
        };
        payload.openDeepResearch = {
          baseUrl: runtimeConfigFormView.readInputValue("#runtimeOpenDeepResearchBaseUrlInput"),
          assistantId: runtimeConfigFormView.readInputValue("#runtimeOpenDeepResearchAssistantInput"),
          model: runtimeConfigFormView.readInputValue("#runtimeOpenDeepResearchModelInput"),
          searchApi: runtimeConfigFormView.readInputValue("#runtimeOpenDeepResearchSearchApiInput"),
          searchEndpoint: runtimeConfigFormView.readInputValue("#runtimeOpenDeepResearchSearchEndpointInput"),
          timeoutMinutes: runtimeConfigFormView.readInputValue("#runtimeOpenDeepResearchTimeoutInput") || "40",
          autoApprove: runtimeConfigFormView.readInputValue("#runtimeIndustryResearchAutoApproveInput") || "0"
        };
      }
      if (normalizedScope === "backgroundTasks" || normalizedScope === "all") {
        payload.backgroundTasks = {
          wikiLintEnabled: runtimeConfigFormView.readInputValue("#runtimeWikiLintWorkerEnabledInput"),
          wikiLintIntervalMinutes: runtimeConfigFormView.readInputValue("#runtimeWikiLintIntervalMinutesInput"),
          subscribedIndustries: runtimeConfigFormView.readInputValue("#runtimeSubscribedIndustriesInput")
        };
        payload.companyProfileV2 = {
          mode: runtimeConfigFormView.readInputValue("#runtimeCompanyProfileV2ModeInput"),
          remediationEnabled: runtimeConfigFormView.readInputValue("#runtimeCompanyProfileV2RemediationEnabledInput"),
          maxAttempts: runtimeConfigFormView.readInputValue("#runtimeCompanyProfileV2MaxAttemptsInput"),
          maxDeferredCycles: runtimeConfigFormView.readInputValue("#runtimeCompanyProfileV2MaxDeferredCyclesInput")
        };
        payload.financingReports = {
          enabled: runtimeConfigFormView.readInputValue("#runtimeFinancingReportWorkerEnabledInput"),
          pollMinutes: runtimeConfigFormView.readInputValue("#runtimeFinancingReportPollMinutesInput"),
          runOnStart: runtimeConfigFormView.readInputValue("#runtimeFinancingReportRunOnStartInput"),
          weeklyEnabled: runtimeConfigFormView.readInputValue("#runtimeFinancingReportWeeklyEnabledInput"),
          weeklyRunDay: runtimeConfigFormView.readInputValue("#runtimeFinancingReportWeeklyRunDayInput"),
          weeklyRunAt: runtimeConfigFormView.readInputValue("#runtimeFinancingReportWeeklyRunAtInput"),
          weeklyLookbackDays: runtimeConfigFormView.readInputValue("#runtimeFinancingReportWeeklyLookbackDaysInput"),
          monthlyEnabled: runtimeConfigFormView.readInputValue("#runtimeFinancingReportMonthlyEnabledInput"),
          monthlyRunDays: runtimeConfigFormView.readInputValue("#runtimeFinancingReportMonthlyRunDaysInput"),
          monthlyRunAt: runtimeConfigFormView.readInputValue("#runtimeFinancingReportMonthlyRunAtInput"),
          monthlyLookbackDays: runtimeConfigFormView.readInputValue("#runtimeFinancingReportMonthlyLookbackDaysInput"),
          semiannualEnabled: runtimeConfigFormView.readInputValue("#runtimeFinancingReportSemiannualEnabledInput"),
          semiannualRunMonths: runtimeConfigFormView.readInputValue("#runtimeFinancingReportSemiannualRunMonthsInput"),
          semiannualRunDay: runtimeConfigFormView.readInputValue("#runtimeFinancingReportSemiannualRunDayInput"),
          semiannualRunAt: runtimeConfigFormView.readInputValue("#runtimeFinancingReportSemiannualRunAtInput"),
          semiannualLookbackDays: runtimeConfigFormView.readInputValue("#runtimeFinancingReportSemiannualLookbackDaysInput")
        };
      }
      return payload;
    }

    function applyOptimisticRuntimeConfig(payload = {}) {
      const runtimeConfig = getRuntimeConfig() || {};
      const next = { ...runtimeConfig };
      if (payload.crawler) {
        next.crawler = {
          ...(runtimeConfig.crawler || {}),
          ...payload.crawler,
          startupSites: mergeStartupSiteToggles(runtimeConfig.crawler?.startupSites, payload.crawler.startupSiteToggles)
        };
      }
      if (payload.webSearch) {
        next.webSearch = {
          ...(runtimeConfig.webSearch || {}),
          ...payload.webSearch,
          apiKeyConfigured: runtimeConfig.webSearch?.apiKeyConfigured || Boolean(payload.webSearch.apiKey),
          apiKeyMask: payload.webSearch.apiKey ? "已更新" : runtimeConfig.webSearch?.apiKeyMask
        };
      }
      if (payload.openDeepResearch) {
        next.openDeepResearch = { ...(runtimeConfig.openDeepResearch || {}), ...payload.openDeepResearch };
      }
      if (payload.chromiumSearch) {
        next.chromiumSearch = { ...(runtimeConfig.chromiumSearch || {}), ...payload.chromiumSearch };
      }
      if (payload.backgroundTasks) {
        next.backgroundTasks = { ...(runtimeConfig.backgroundTasks || {}), ...payload.backgroundTasks };
      }
      if (payload.companyProfileV2) {
        next.companyProfileV2 = {
          ...(runtimeConfig.companyProfileV2 || {}),
          ...payload.companyProfileV2
        };
      }
      if (payload.financingReports) {
        next.financingReports = { ...(runtimeConfig.financingReports || {}), ...payload.financingReports };
      }
      setRuntimeConfig(next);
    }

    return {
      buildRuntimeConfigPayload,
      applyOptimisticRuntimeConfig,
      mergeStartupSiteToggles
    };
  }

  function mergeStartupSiteToggles(sites = [], toggles = {}) {
    if (!Array.isArray(sites)) return sites;
    return sites.map((site) => ({
      ...site,
      enabled: Object.prototype.hasOwnProperty.call(toggles, site.id) ? toggles[site.id] : site.enabled
    }));
  }

  function readChromiumEngineConfig(view) {
    return Object.fromEntries(["Bing", "Brave", "Startpage"].map((label) => {
      const enabled = view.readInputValue(`#runtimeChromiumEngine${label}EnabledInput`);
      const defaultEnabled = view.readInputValue(`#runtimeChromiumEngine${label}DefaultInput`);
      const weight = view.readInputValue(`#runtimeChromiumEngine${label}WeightInput`);
      const timeoutMs = view.readInputValue(`#runtimeChromiumEngine${label}TimeoutInput`);
      const maxConcurrency = view.readInputValue(`#runtimeChromiumEngine${label}ConcurrencyInput`);
      const minimumIntervalMs = view.readInputValue(`#runtimeChromiumEngine${label}IntervalInput`);
      const config = {
        ...(enabled ? { enabled: enabled === "true" } : {}),
        ...(defaultEnabled ? { defaultEnabled: defaultEnabled === "true" } : {}),
        ...(weight ? { weight } : {}),
        ...(timeoutMs ? { timeoutMs } : {}),
        ...(maxConcurrency ? { maxConcurrency } : {}),
        ...(minimumIntervalMs !== "" ? { minimumIntervalMs } : {})
      };
      return [label.toLowerCase(), config];
    }).filter(([, config]) => Object.keys(config).length));
  }

  const api = { create, mergeStartupSiteToggles, readChromiumEngineConfig };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiRuntimeConfigPayloadBuilder = api;
})(typeof window !== "undefined" ? window : globalThis);
