(function initWikiAdminSearchConfigView(global) {
  const utils = global.WikiAdminViewUtils || (typeof require === "function" ? require("./admin-view-utils.js") : {});
  const sourceSections = global.WikiAdminSearchSourceSectionsView || (typeof require === "function" ? require("./admin-search-source-sections-view.js") : {});
  const { renderOption, normalizeOptionValue, formatWebSearchTestResult } = utils;

  function renderCrawlerConfigForm({ runtimeConfig, webSearchTestResult, escapeHtml }) {
    const crawler = runtimeConfig?.crawler || runtimeConfig?.model?.crawler || {};
    const chromiumSearch = runtimeConfig?.chromiumSearch || {};
    const webSearch = runtimeConfig?.webSearch || {};
    const openDeepResearch = runtimeConfig?.openDeepResearch || {};
    const startupSites = normalizeStartupSitesForView(crawler.startupSites);
    return `<div class="runtime-config-form search-config-source-list">
      ${sourceSections.renderRoutingSection({ crawler, escapeHtml })}
      ${sourceSections.renderStartupSitesSection({ crawler, startupSites, renderStatus: renderStartupSiteStatusCode, escapeHtml })}
      ${sourceSections.renderSourceGroup({
        id: "chromium", title: "Chromium Search", description: "Bing、Brave、Startpage 浏览器搜索", escapeHtml,
        html: renderChromiumSearchFields(chromiumSearch, escapeHtml)
      })}
      ${sourceSections.renderWebSearchSection({ webSearch, escapeHtml })}
      ${sourceSections.renderDeepResearchSection({ openDeepResearch, escapeHtml })}
    </div>
    <p class="muted">通用搜索固定使用 Chromium Search；创业媒体、AI 联网搜索和 Deep Research 是独立来源。US/海外雷达仍使用独立英文 Bing。</p>
    <div class="model-actions">
      <button class="primary-button" type="button" data-save-runtime-config="search">保存搜索配置</button>
      <button class="ghost-button" type="button" id="webSearchTestBtn">测试联网搜索</button>
      <button class="ghost-button" type="button" id="chromiumSearchTestBtn">测试 Chromium 搜索</button>
      <button class="ghost-button" type="button" id="chromiumSearchStatusBtn">刷新引擎状态</button>
      <button class="ghost-button" type="button" id="openDeepResearchTestBtn">测试 Deep Research</button>
      <span class="muted">${escapeHtml(formatWebSearchTestResult(webSearchTestResult))}</span>
    </div>`;
  }

  function renderChromiumSearchFields(chromiumSearch, escapeHtml) {
    return `<div class="chromium-search-primary-settings">
      <label>默认搜索引擎
        <select id="runtimeChromiumSearchEnginesInput">
          ${renderOption("", "未配置（Bing + Brave）", chromiumSearch.defaultEngines || "", escapeHtml)}
          ${renderOption("bing,brave,startpage", "Bing + Brave + Startpage", chromiumSearch.defaultEngines || "", escapeHtml)}
          ${renderOption("bing,brave", "Bing + Brave", chromiumSearch.defaultEngines || "", escapeHtml)}
          ${renderOption("bing", "仅 Bing", chromiumSearch.defaultEngines || "", escapeHtml)}
          ${renderOption("brave", "仅 Brave", chromiumSearch.defaultEngines || "", escapeHtml)}
          ${renderOption("startpage", "仅 Startpage", chromiumSearch.defaultEngines || "", escapeHtml)}
        </select>
      </label>
      <label>测试查询<input id="runtimeChromiumSearchTestQueryInput" type="search" value="" autocomplete="off" placeholder="输入关键词后点击下方测试按钮" /></label>
    </div>
    <div class="chromium-engine-card-grid">
      ${renderChromiumEngineSettings(chromiumSearch.engineConfig, chromiumSearch.runtimeStatus, escapeHtml)}
    </div>
    <details class="chromium-search-advanced-settings">
      <summary><strong>高级设置</strong><span>服务地址、语言、结果限制、排序权重与并发控制</span></summary>
      <div class="chromium-search-advanced-grid">
        <label>Chromium Search URL<input id="runtimeChromiumSearchBaseUrlInput" type="url" value="${escapeHtml(chromiumSearch.baseUrl || "")}" autocomplete="off" /></label>
        <label>Bing URL<input id="runtimeChromiumSearchBingBaseUrlInput" type="url" value="${escapeHtml(chromiumSearch.bingBaseUrl || "")}" autocomplete="off" /></label>
        <label>Brave URL<input id="runtimeChromiumSearchBraveBaseUrlInput" type="url" value="${escapeHtml(chromiumSearch.braveBaseUrl || "")}" autocomplete="off" /></label>
        <label>Startpage URL<input id="runtimeChromiumSearchStartpageBaseUrlInput" type="url" value="${escapeHtml(chromiumSearch.startpageBaseUrl || "")}" autocomplete="off" /></label>
        <label>默认语言
          <select id="runtimeChromiumSearchLanguageInput">
            ${renderOption("", "未配置（zh-CN）", chromiumSearch.defaultLanguage || "", escapeHtml)}
            ${renderOption("zh-CN", "中文（zh-CN）", chromiumSearch.defaultLanguage || "", escapeHtml)}
            ${renderOption("en-US", "英文（en-US）", chromiumSearch.defaultLanguage || "", escapeHtml)}
          </select>
        </label>
        <label>默认搜索分类
          <select id="runtimeChromiumSearchCategoriesInput">
            ${renderOption("", "未配置（网页）", chromiumSearch.defaultCategories || "", escapeHtml)}
            ${renderOption("general", "网页", chromiumSearch.defaultCategories || "", escapeHtml)}
            ${renderOption("general,news", "网页 + 新闻", chromiumSearch.defaultCategories || "", escapeHtml)}
            ${renderOption("news", "新闻", chromiumSearch.defaultCategories || "", escapeHtml)}
          </select>
        </label>
        <label>页面超时毫秒<input id="runtimeChromiumSearchTimeoutInput" type="number" min="1000" max="60000" value="${escapeHtml(chromiumSearch.timeoutMs || "")}" autocomplete="off" /></label>
        <label>最大尝试次数<input id="runtimeChromiumSearchAttemptsInput" type="number" min="1" max="5" value="${escapeHtml(chromiumSearch.maxAttempts || "")}" autocomplete="off" /></label>
        <label>最大结果数<input id="runtimeChromiumSearchResultsInput" type="number" min="1" max="50" value="${escapeHtml(chromiumSearch.maxResults || "")}" autocomplete="off" /></label>
        ${renderChromiumEngineAdvancedSettings(chromiumSearch.engineConfig, escapeHtml)}
      </div>
    </details>`;
  }

  function normalizeStartupSitesForView(value) {
    const fallback = [
      { id: "36kr", name: "36氪", enabled: "" },
      { id: "cyzone", name: "创业邦", enabled: "" },
      { id: "leiphone", name: "雷峰网", enabled: "" },
      { id: "pingwest", name: "品玩", enabled: "" },
      { id: "technode", name: "动点科技", enabled: "" }
    ];
    if (!Array.isArray(value) || !value.length) return fallback;
    return value.map((site, index) => ({
      id: normalizeOptionValue(site.id || fallback[index]?.id || site.name || ""),
      name: normalizeOptionValue(site.name || fallback[index]?.name || site.id || ""),
      enabled: normalizeOptionValue(site.enabled ?? ""),
      lastStatus: site.lastStatus || null
    })).filter((site) => site.id && site.name);
  }

  function renderStartupSiteStatusCode(site, escapeHtml) {
    const statusCode = Number(site?.lastStatus?.statusCode || 0);
    const label = statusCode ? String(statusCode) : "-";
    const ok = statusCode >= 200 && statusCode < 300;
    const className = statusCode ? (ok ? "status-code-ok" : "status-code-bad") : "status-code-empty";
    return `<span class="startup-site-status-code ${className}" title="${escapeHtml(site?.lastStatus?.checkedAt || "")}">${escapeHtml(label)}</span>`;
  }

  function renderChromiumEngineSettings(value, runtimeStatus, escapeHtml) {
    const config = parseJsonObject(value);
    return ["bing", "brave", "startpage"].map((name) => {
      const item = config[name] || {};
      const engineStatus = runtimeStatus?.search?.engines?.[name] || {};
      const health = engineStatus.health || {};
      const execution = engineStatus.execution || {};
      const metrics = runtimeStatus?.metrics?.engines?.[name] || {};
      const label = name === "startpage" ? "Startpage" : name[0].toUpperCase() + name.slice(1);
      return `<fieldset class="chromium-engine-settings" data-chromium-engine="${name}">
        <legend>${label}</legend>
        <label>启用<select id="runtimeChromiumEngine${label}EnabledInput">${renderOption("", "继承默认", booleanValue(item.enabled), escapeHtml)}${renderOption("true", "启用", booleanValue(item.enabled), escapeHtml)}${renderOption("false", "禁用", booleanValue(item.enabled), escapeHtml)}</select></label>
        <label>默认启用<select id="runtimeChromiumEngine${label}DefaultInput">${renderOption("", "继承旧配置", booleanValue(item.defaultEnabled), escapeHtml)}${renderOption("true", "启用", booleanValue(item.defaultEnabled), escapeHtml)}${renderOption("false", "禁用", booleanValue(item.defaultEnabled), escapeHtml)}</select></label>
        <div class="muted chromium-engine-runtime-status">${escapeHtml(formatEngineRuntimeStatus({ health, execution, metrics }))}</div>
        <button class="ghost-button" type="button" data-chromium-engine-probe="${name}">受控探测</button>
      </fieldset>`;
    }).join("");
  }

  function renderChromiumEngineAdvancedSettings(value, escapeHtml) {
    const config = parseJsonObject(value);
    const settings = ["bing", "brave", "startpage"].map((name) => {
      const item = config[name] || {};
      const label = name === "startpage" ? "Startpage" : name[0].toUpperCase() + name.slice(1);
      return `<fieldset class="chromium-engine-advanced-settings">
        <legend>${label} 调度</legend>
        <label>排序权重<input id="runtimeChromiumEngine${label}WeightInput" type="number" min="0.1" max="10" step="0.1" value="${escapeHtml(item.weight ?? "")}" /></label>
        <label>超时毫秒<input id="runtimeChromiumEngine${label}TimeoutInput" type="number" min="1000" max="60000" value="${escapeHtml(item.timeoutMs ?? "")}" /></label>
        <label>最大并发<input id="runtimeChromiumEngine${label}ConcurrencyInput" type="number" min="1" max="20" value="${escapeHtml(item.maxConcurrency ?? "")}" /></label>
        <label>最小请求间隔毫秒<input id="runtimeChromiumEngine${label}IntervalInput" type="number" min="0" max="60000" value="${escapeHtml(item.minimumIntervalMs ?? "")}" /></label>
      </fieldset>`;
    }).join("");
    return `<div class="chromium-engine-advanced-grid">${settings}</div>`;
  }

  function formatEngineRuntimeStatus({ health = {}, execution = {}, metrics = {} } = {}) {
    if (!health.status) return "状态尚未加载";
    return [
      `状态 ${health.status}`,
      health.lastFailureCode ? `最近失败 ${health.lastFailureCode}` : "",
      metrics.requests ? `成功率 ${Math.round((metrics.successRate || 0) * 100)}%` : "暂无请求",
      metrics.latencyMs?.samples ? `P95 ${metrics.latencyMs.p95}ms` : "",
      `活动 ${execution.activeRequests || 0}`,
      `排队 ${execution.queuedRequests || 0}`,
      health.suspendedUntil ? `恢复时间 ${new Date(health.suspendedUntil).toLocaleString()}` : ""
    ].filter(Boolean).join(" · ");
  }

  function parseJsonObject(value) {
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
    try {
      const parsed = JSON.parse(String(value || "{}"));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function booleanValue(value) {
    return typeof value === "boolean" ? String(value) : "";
  }

  const api = { formatEngineRuntimeStatus, renderChromiumEngineSettings, renderCrawlerConfigForm, normalizeStartupSitesForView, renderStartupSiteStatusCode };
  global.WikiAdminSearchConfigView = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
