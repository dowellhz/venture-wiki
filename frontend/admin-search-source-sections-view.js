(function initWikiAdminSearchSourceSectionsView(global) {
  const utils = global.WikiAdminViewUtils || (typeof require === "function" ? require("./admin-view-utils.js") : {});
  const { renderOption, secretInputAttrs, normalizeOptionValue, normalizeAnthropicEndpointUrlForView } = utils;

  function renderSourceGroup({ id, title, description, html, open = false, escapeHtml }) {
    return `<details class="search-source-group" data-search-source="${escapeHtml(id)}" ${open ? "open" : ""}>
      <summary><strong>${escapeHtml(title)}</strong><span>${escapeHtml(description)}</span></summary>
      <div class="search-source-grid">${html}</div>
    </details>`;
  }

  function renderRoutingSection({ crawler, escapeHtml }) {
    return renderSourceGroup({
      id: "routing", title: "搜索路由", description: "Chromium 通用搜索总开关", open: true, escapeHtml,
      html: `<label>搜索总开关
        <select id="runtimeSearchEnabledInput" data-runtime-search-field="crawler.enabled">
          ${renderOption("", "未配置（运行时启用）", crawler.enabled || "", escapeHtml)}
          ${renderOption("1", "启用", crawler.enabled || "", escapeHtml)}
          ${renderOption("0", "禁用", crawler.enabled || "", escapeHtml)}
        </select>
      </label>`
    });
  }

  function renderStartupSitesSection({ crawler, startupSites, renderStatus, escapeHtml }) {
    return renderSourceGroup({
      id: "startup-sites", title: "创业媒体站内搜索", description: "36氪、创业邦等独立站内来源", escapeHtml,
      html: `<label>站内搜索总开关
        <select id="runtimeStartupSiteSearchEnabledInput" data-runtime-search-field="crawler.startupSiteEnabled">
          ${renderOption("", "未配置（运行时启用）", crawler.startupSiteEnabled || "", escapeHtml)}
          ${renderOption("1", "启用", crawler.startupSiteEnabled || "", escapeHtml)}
          ${renderOption("0", "禁用", crawler.startupSiteEnabled || "", escapeHtml)}
        </select>
      </label>
      ${startupSites.map((site) => `<label class="startup-site-toggle-row">
        <span>${escapeHtml(site.name)}</span>
        <select data-runtime-startup-site="${escapeHtml(site.id)}" data-runtime-search-field="crawler.startupSite">
          ${renderOption("", "继承总开关", site.enabled || "", escapeHtml)}
          ${renderOption("1", "启用", site.enabled || "", escapeHtml)}
          ${renderOption("0", "禁用", site.enabled || "", escapeHtml)}
        </select>
        ${renderStatus(site, escapeHtml)}
      </label>`).join("")}`
    });
  }

  function renderWebSearchSection({ webSearch, escapeHtml }) {
    const provider = normalizeOptionValue(webSearch.provider || "");
    const isBocha = provider === "bocha";
    const model = normalizeOptionValue(webSearch.model || "");
    const baseUrl = isBocha ? (webSearch.baseUrl || "") : normalizeAnthropicEndpointUrlForView(webSearch.baseUrl || "");
    return renderSourceGroup({
      id: "web-search", title: "AI 联网搜索", description: "DeepSeek WebSearch 或 Bocha", escapeHtml,
      html: `<label>联网搜索
        <select id="runtimeDeepseekWebSearchEnabledInput" data-runtime-search-field="webSearch.enabled">
          ${renderOption("", "未配置（运行时启用）", webSearch.enabled || "", escapeHtml)}
          ${renderOption("1", "启用", webSearch.enabled || "", escapeHtml)}
          ${renderOption("0", "禁用", webSearch.enabled || "", escapeHtml)}
        </select>
      </label>
      <label>联网搜索来源
        <select id="runtimeWebSearchProviderInput">
          ${renderOption("", "未配置（运行时使用 DeepSeek）", provider, escapeHtml)}
          ${renderOption("deepseek", "DeepSeek WebSearch", provider, escapeHtml)}
          ${renderOption("bocha", "Bocha", provider, escapeHtml)}
        </select>
      </label>
      <label>联网搜索模型
        <select id="runtimeWebSearchModelInput" ${isBocha ? "disabled" : ""}>
          ${renderOption("", "未配置（运行时使用 deepseek-v4-flash）", model, escapeHtml)}
          ${["deepseek-flash", "deepseek-v4-flash", "deepseek-v4-pro"].map((name) => renderOption(name, name === "deepseek-flash" ? "DeepSeek V4.1 Flash (deepseek-flash)" : name, model, escapeHtml)).join("")}
        </select>
      </label>
      <label>联网搜索 URL<input id="runtimeWebSearchBaseUrlInput" type="url" value="${escapeHtml(baseUrl)}" autocomplete="off" /></label>
      <label>联网搜索 API Key
        <input id="runtimeWebSearchSecretInput" type="text" value="${escapeHtml(webSearch.apiKeyConfigured ? webSearch.apiKeyMask : "")}" data-current-mask="${escapeHtml(webSearch.apiKeyConfigured ? webSearch.apiKeyMask : "")}" ${secretInputAttrs()} />
      </label>
      <label>工具名称<input id="runtimeWebSearchToolInput" type="text" value="${escapeHtml(webSearch.tool || "")}" autocomplete="off" ${isBocha ? "disabled" : ""} /></label>
      <label>最大调用次数<input id="runtimeWebSearchMaxUsesInput" type="number" min="1" max="20" value="${escapeHtml(webSearch.maxUses || "")}" autocomplete="off" /></label>`
    });
  }

  function renderDeepResearchSection({ openDeepResearch, escapeHtml }) {
    return renderSourceGroup({
      id: "deep-research", title: "Deep Research", description: "研究 Agent 的搜索与发布参数", escapeHtml,
      html: `<label>Deep Research URL<input id="runtimeOpenDeepResearchBaseUrlInput" type="url" value="${escapeHtml(openDeepResearch.baseUrl || "")}" autocomplete="off" /></label>
      <label>Deep Research Assistant<input id="runtimeOpenDeepResearchAssistantInput" type="text" value="${escapeHtml(openDeepResearch.assistantId || "")}" autocomplete="off" /></label>
      <label>Deep Research 模型<input id="runtimeOpenDeepResearchModelInput" type="text" value="${escapeHtml(openDeepResearch.model || "")}" autocomplete="off" /></label>
      <label>Deep Research 搜索 API
        <select id="runtimeOpenDeepResearchSearchApiInput">
          ${renderOption("", "未单独配置", openDeepResearch.searchApi || "", escapeHtml)}
          ${renderOption("wiki", "Wiki 内部搜索", openDeepResearch.searchApi || "", escapeHtml)}
          ${renderOption("tavily", "Tavily", openDeepResearch.searchApi || "", escapeHtml)}
          ${renderOption("duckduckgo", "DuckDuckGo", openDeepResearch.searchApi || "", escapeHtml)}
          ${renderOption("openai", "OpenAI Native Web Search", openDeepResearch.searchApi || "", escapeHtml)}
          ${renderOption("anthropic", "Anthropic Native Web Search", openDeepResearch.searchApi || "", escapeHtml)}
          ${renderOption("none", "不搜索", openDeepResearch.searchApi || "", escapeHtml)}
        </select>
      </label>
      <label>Deep Research 搜索 Endpoint<input id="runtimeOpenDeepResearchSearchEndpointInput" type="url" value="${escapeHtml(openDeepResearch.searchEndpoint || "")}" autocomplete="off" /></label>
      <label>Deep Research 超时分钟<input id="runtimeOpenDeepResearchTimeoutInput" type="number" min="1" max="120" value="${escapeHtml(openDeepResearch.timeoutMinutes || "")}" autocomplete="off" /></label>
      <label>行业研究自动发布
        <select id="runtimeIndustryResearchAutoApproveInput">
          ${renderOption("", "未配置（进入审核）", openDeepResearch.autoApprove || "", escapeHtml)}
          ${renderOption("0", "进入审核", openDeepResearch.autoApprove || "", escapeHtml)}
          ${renderOption("1", "自动发布", openDeepResearch.autoApprove || "", escapeHtml)}
        </select>
      </label>`
    });
  }

  const api = { renderSourceGroup, renderRoutingSection, renderStartupSitesSection, renderWebSearchSection, renderDeepResearchSection };
  global.WikiAdminSearchSourceSectionsView = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
