const { assertTextFragment } = require("./helpers/text-assertions.js");
const assert = require("node:assert/strict");
const test = require("node:test");

global.window = global;
require("../frontend/admin-view.js");
require("../frontend/admin-feishu-config-view.js");

test("admin view exposes pure config panel renderer", () => {
  const panels = global.WikiAdminView.renderAdminConfigPanelsHtml({
    modelConfig: null,
    runtimeConfig: {},
    modelTestResult: null,
    webSearchTestResult: null,
    escapeHtml: (value) => String(value || "")
  });

  assert.match(panels.crawlerConfig, /admin-config-details/);
  assert.match(panels.crawlerConfig, /展开搜索参数/);
  assert.match(panels.crawlerConfig, /搜索总开关/);
  assert.match(panels.crawlerConfig, /通用搜索固定使用 Chromium Search/);
  assert.match(panels.crawlerConfig, /Chromium Search/);
  assert.match(panels.crawlerConfig, /Bing \+ Brave/);
  assert.match(panels.crawlerConfig, /Bing \+ Brave \+ Startpage/);
  assert.match(panels.crawlerConfig, /id="runtimeChromiumSearchBraveBaseUrlInput"/);
  assert.match(panels.crawlerConfig, /id="runtimeChromiumSearchStartpageBaseUrlInput"/);
  assert.match(panels.crawlerConfig, /id="runtimeChromiumEngineBingEnabledInput"/);
  assert.match(panels.crawlerConfig, /id="runtimeChromiumEngineStartpageWeightInput"/);
  assert.match(panels.crawlerConfig, /id="runtimeChromiumEngineBraveConcurrencyInput"/);
  assert.match(panels.crawlerConfig, /id="runtimeChromiumEngineStartpageIntervalInput"/);
  assert.match(panels.crawlerConfig, /id="chromiumSearchTestBtn"/);
  assert.match(panels.crawlerConfig, /data-search-source="routing"[^>]*open/);
  assert.match(panels.crawlerConfig, /data-search-source="startup-sites"/);
  assert.doesNotMatch(panels.crawlerConfig, /runtimeLegacySearch/);
  assert.match(panels.crawlerConfig, /data-search-source="chromium"/);
  assert.match(panels.crawlerConfig, /data-search-source="web-search"/);
  assert.match(panels.crawlerConfig, /data-search-source="deep-research"/);
  assert.match(panels.crawlerConfig, /US\/海外雷达仍使用独立英文 Bing/);
  assert.match(panels.backgroundTaskConfig, /展开后台任务参数/);
  assert.match(panels.backgroundTaskConfig, /Wiki 自动清洗/);
  assert.match(panels.modelConfig, /模型配置仅在 Node 后端模式下可见/);
});

test("admin view exposes pure audit trail html renderer", () => {
  const result = global.WikiAdminView.renderAuditTrailHtml({
    auditEvents: [{ type: "qa.deepseek.success", at: "2026-06-29T00:00:00.000Z", detail: { actor: "测试" } }],
    activeBefore: "qa",
    escapeHtml: (value) => String(value || "")
  });

  assert.equal(result.active, "qa");
  assert.match(result.html, /data-audit-type="qa"/);
  assert.match(result.html, /问答成功/);
});

test("admin view reports Chromium engine coverage and partial failures", () => {
  const message = global.WikiAdminViewUtils.formatWebSearchTestResult({
    ok: true,
    kind: "chromiumSearch",
    latencyMs: 123,
    resultCount: 5,
    engines: ["bing", "brave"],
    unresponsiveEngines: [["brave", "news", "blocked"]]
  });
  assert.match(message, /引擎 bing \+ brave/);
  assert.match(message, /部分失败 brave\/news/);
});

test("admin search config renders startup site status codes with colors", () => {
  const nodes = new Map();
  const $ = (selector) => {
    const id = String(selector || "").replace(/^#/, "");
    if (!nodes.has(id)) nodes.set(id, { innerHTML: "", dataset: {}, querySelectorAll: () => [] });
    return nodes.get(id);
  };

  global.WikiAdminView.renderAdminView({
    $,
    serverInfo: {},
    connectors: [],
    modelConfig: null,
    runtimeConfig: {
      crawler: {
        startupSites: [
          { id: "36kr", name: "36氪", enabled: "1", lastStatus: { statusCode: 200, checkedAt: "2026-06-25T00:00:00.000Z" } },
          { id: "cyzone", name: "创业邦", enabled: "1", lastStatus: { statusCode: 403, checkedAt: "2026-06-25T00:01:00.000Z" } }
        ]
      }
    },
    feishuTestResult: null,
    modelTestResult: {},
    webSearchTestResult: null,
    auditEvents: [],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintConfig: {},
    lintHealth: {},
    taxonomy: {},
    taxonomyEditorMessage: "",
    auth: {},
    activeView: "admin",
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  });

  const html = nodes.get("crawlerConfig").innerHTML;
  assert.match(html, /status-code-ok[^>]*>200<\/span>/);
  assert.match(html, /status-code-bad[^>]*>403<\/span>/);
});

test("admin search config renders Chromium health metrics and controlled probes", () => {
  const html = global.WikiAdminSearchConfigView.renderCrawlerConfigForm({
    runtimeConfig: { chromiumSearch: { runtimeStatus: {
      search: { engines: { bing: { health: { status: "suspended", lastFailureCode: "captcha", suspendedUntil: 1780000000000 }, execution: { activeRequests: 1, queuedRequests: 2 } } } },
      metrics: { engines: { bing: { requests: 10, successRate: 0.8, latencyMs: { samples: 10, p95: 900 } } } }
    } } },
    webSearchTestResult: null,
    escapeHtml: (value) => String(value || "")
  });
  assert.match(html, /状态 suspended/);
  assert.match(html, /最近失败 captcha/);
  assert.match(html, /成功率 80%/);
  assert.match(html, /P95 900ms/);
  assert.match(html, /data-chromium-engine-probe="bing"/);
  assert.match(html, /id="chromiumSearchStatusBtn"/);
});

test("admin search config keeps frequent Chromium controls visible and advanced controls collapsed", () => {
  const html = global.WikiAdminSearchConfigView.renderCrawlerConfigForm({
    runtimeConfig: { chromiumSearch: {} },
    webSearchTestResult: null,
    escapeHtml: (value) => String(value || "")
  });
  assert.match(html, /class="chromium-search-primary-settings"/);
  assert.match(html, /class="chromium-engine-card-grid"/);
  assert.match(html, /<details class="chromium-search-advanced-settings">/);
  assert.doesNotMatch(html, /<details class="chromium-search-advanced-settings"[^>]*\sopen/);
  assert.match(html, /高级设置/);
  assert.match(html, /id="runtimeChromiumEngineBingEnabledInput"/);
  assert.match(html, /id="runtimeChromiumEngineBingWeightInput"/);
  assert.match(html, /id="runtimeChromiumSearchBaseUrlInput"/);
});

test("model settings render provider-specific models and collapse connection details", () => {
  const html = global.WikiAdminModelConfigView.renderModelConfigForm({
    modelConfig: null,
    runtimeConfig: {
      model: {
        activeId: "openai-main",
        qaActiveId: "openai-qa",
        profiles: [
          { id: "deepseek-main", provider: "deepseek", model: "deepseek-v4-flash", baseUrl: "https://api.deepseek.com/chat/completions", apiKeyConfigured: true, apiKeyMask: "sk-deep...seek" },
          { id: "openai-main", provider: "openai", model: "gpt-4.1", baseUrl: "https://api.openai.com/v1/chat/completions", apiKeyConfigured: true, apiKeyMask: "sk-open...ai" },
          { id: "openai-qa", provider: "openai", model: "gpt-4o-mini" }
        ]
      }
    },
    modelTestResult: null,
    webSearchTestResult: null,
    escapeHtml: (value) => String(value || "")
  });

  const mainModelSelect = html.match(/id="runtimeMainModelNameSelect"[\s\S]*?<\/select>/)?.[0] || "";
  assert.match(mainModelSelect, /gpt-5\.6/);
  assert.match(mainModelSelect, /gpt-5\.6-sol/);
  assert.match(mainModelSelect, /gpt-5\.6-terra/);
  assert.match(mainModelSelect, /gpt-5\.6-luna/);
  assert.match(mainModelSelect, /gpt-4\.1/);
  assert.match(mainModelSelect, /gpt-4o/);
  assert.doesNotMatch(mainModelSelect, /deepseek-v4/);
  const mainCard = html.match(/主模型配置[\s\S]*?(?=<div class="model-role-card">)/)?.[0] || "";
  assertTextFragment(mainCard, "https://api.openai.com/v1/chat/completions");
  assert.match(mainCard, /sk-open\.\.\.ai/);
  assert.doesNotMatch(mainCard, /api\.deepseek\.com|sk-deep/);
  assert.match(html, /<details class="compact-settings-details model-connection-details">/);
  assert.doesNotMatch(html, /model-connection-details"\s+open/);
  assert.equal((html.match(/data-save-runtime-config="model"/g) || []).length, 1);
});

test("model settings expose current MiniMax and Ollama model choices", () => {
  const html = global.WikiAdminModelConfigView.renderModelConfigForm({
    modelConfig: null,
    runtimeConfig: {
      model: {
        activeId: "minimax",
        qaActiveId: "ollama",
        profiles: [
          { id: "minimax", provider: "minimax", model: "MiniMax-M2.7" },
          { id: "ollama", provider: "ollama", model: "llama3.1", requiresApiKey: false }
        ]
      }
    },
    modelTestResult: null,
    webSearchTestResult: null,
    escapeHtml: (value) => String(value || "")
  });

  const mainModelSelect = html.match(/id="runtimeMainModelNameSelect"[\s\S]*?<\/select>/)?.[0] || "";
  assert.match(mainModelSelect, /MiniMax-M3/);
  assert.match(mainModelSelect, /MiniMax-M2\.7-highspeed/);
  assert.match(mainModelSelect, /MiniMax-M2\.5/);
  const qaModelSelect = html.match(/id="runtimeQaModelNameSelect"[\s\S]*?<\/select>/)?.[0] || "";
  assert.match(qaModelSelect, /qwen3\.5/);
  assert.match(qaModelSelect, /gemma4/);
  assert.match(qaModelSelect, /deepseek-r1/);
  assert.doesNotMatch(qaModelSelect, /MiniMax-M3/);
});

test("admin wiki lint panel renders remediation toggles", () => {
  const nodes = new Map();
  const $ = (selector) => {
    const id = String(selector || "").replace(/^#/, "");
    if (!nodes.has(id)) nodes.set(id, { innerHTML: "", dataset: {}, querySelectorAll: () => [] });
    return nodes.get(id);
  };

  global.WikiAdminView.renderAdminView({
    $,
    serverInfo: {},
    connectors: [],
    modelConfig: null,
    runtimeConfig: {},
    feishuTestResult: null,
    modelTestResult: {},
    webSearchTestResult: null,
    auditEvents: [],
    lintFindings: [{
      id: "finding1",
      status: "awaiting_review",
      title: "测试公司",
      candidates: [{ id: "rebuild_citations", label: "重建引用" }],
      detail: { remediation: { patch: { operations: [{ path: "summary" }] } } }
    }],
    lintExecutions: [],
    lintRuns: [],
    lintConfig: { mode: "trust-ai", remediationEnabled: true, remediationAutoApply: false },
    lintHealth: { score: 98, open: 2 },
    taxonomy: {},
    taxonomyEditorMessage: "",
    auth: {},
    activeView: "admin",
    escapeHtml: (value) => String(value || "")
  });

  const html = nodes.get("wikiLintPanel").innerHTML;
  assert.match(html, /data-wiki-lint-remediation="remediationEnabled" data-value="0"[^>]*>AI 补全/);
  assert.match(html, /data-wiki-lint-remediation="remediationAutoApply" data-value="1"[^>]*>自动应用/);
  assert.match(html, /data-wiki-lint-apply-remediation="finding1"[^>]*>应用 AI 修补/);
  assert.match(html, /data-wiki-lint-apply="finding1" data-candidate-id="rebuild_citations"[^>]*>应用修正/);
});

test("admin config inputs do not render non-env placeholders as configured values", () => {
  const panels = global.WikiAdminView.renderAdminConfigPanelsHtml({
    modelConfig: {
      profiles: [{
        id: "deepseek",
        provider: "deepseek",
        providerLabel: "DeepSeek",
        displayName: "DeepSeek",
        model: "deepseek-v4-flash",
        baseUrl: "",
        apiKeyConfigured: false,
        apiKeyMask: "",
        requiresApiKey: true
      }],
      activeId: "deepseek",
      qaActiveId: "deepseek"
    },
    runtimeConfig: {
      crawler: {},
      chromiumSearch: {},
      webSearch: { apiKeyConfigured: false },
      openDeepResearch: { baseUrl: "", assistantId: "", model: "", searchApi: "", searchEndpoint: "" },
      backgroundTasks: {},
      financingReports: {},
      model: {
        profiles: [{
          id: "deepseek",
          provider: "deepseek",
          providerLabel: "DeepSeek",
          displayName: "DeepSeek",
          model: "deepseek-v4-flash",
          baseUrl: "",
          apiKeyConfigured: false,
          apiKeyMask: "",
          requiresApiKey: true
        }],
        activeId: "deepseek",
        qaActiveId: "deepseek"
      }
    },
    modelTestResult: null,
    webSearchTestResult: null,
    escapeHtml: (value) => String(value || "")
  });

  assert.doesNotMatch(panels.crawlerConfig, /placeholder="http:\/\/127\.0\.0\.1:2024"/);
  assert.doesNotMatch(panels.crawlerConfig, /placeholder="未配置"/);
  assert.doesNotMatch(panels.crawlerConfig, /value="open_deep_research"/);
  assert.match(panels.crawlerConfig, /id="runtimeOpenDeepResearchModelInput"[^>]*value=""/);
  assert.match(panels.crawlerConfig, /id="runtimeOpenDeepResearchSearchApiInput"/);
  assert.match(panels.crawlerConfig, /id="runtimeOpenDeepResearchSearchEndpointInput"[^>]*value=""/);
  assert.match(panels.crawlerConfig, /id="runtimeChromiumSearchBaseUrlInput"[^>]*value=""/);
  assert.match(panels.crawlerConfig, /id="runtimeChromiumSearchBingBaseUrlInput"[^>]*value=""/);
  assert.match(panels.crawlerConfig, /id="runtimeChromiumSearchStartpageBaseUrlInput"[^>]*value=""/);
  assert.match(panels.crawlerConfig, /id="runtimeWebSearchBaseUrlInput"[^>]*value=""/);
  assert.match(panels.crawlerConfig, /id="runtimeWebSearchToolInput"[^>]*value=""/);
  assert.match(panels.crawlerConfig, /id="runtimeWebSearchMaxUsesInput"[^>]*value=""/);
  assert.match(panels.crawlerConfig, /id="runtimeOpenDeepResearchTimeoutInput"[^>]*value=""/);
  assert.doesNotMatch(panels.backgroundTaskConfig, /placeholder="例如：AI、机器人、半导体"|placeholder="1,16"|placeholder="1,7"/);
  assert.doesNotMatch(panels.modelConfig, /placeholder="未配置"|placeholder="可留空"/);

  const feishuHtml = global.WikiAdminFeishuConfigView.renderFeishuConfigForm({
    runtimeConfig: { feishu: { connections: [{ id: "default", enabled: "1", appIdConfigured: false, appSecretConfigured: false, verificationTokenConfigured: false }] } },
    connectors: [],
    feishuTestResult: null,
    escapeHtml: (value) => String(value || "")
  });
  assert.doesNotMatch(feishuHtml, /placeholder=/);
});

test("audit trail renders company quality gate events", () => {
  const nodes = new Map();
  const $ = (selector) => {
    const id = String(selector || "").replace(/^#/, "");
    if (!nodes.has(id)) nodes.set(id, { innerHTML: "", dataset: {}, querySelectorAll: () => [] });
    return nodes.get(id);
  };

  global.WikiAdminView.renderAuditTrail({
    $,
    auditEvents: [{
      type: "company.quality_gate",
      at: "2026-06-25T00:00:00.000Z",
      detail: {
        title: "测试公司",
        decision: "blocked",
        qualityScore: 84,
        findings: ["material_evidence_weak"]
      }
    }],
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  });

  const html = nodes.get("auditLog").innerHTML;
  assert.match(html, /公司质量门禁/);
  assert.match(html, /测试公司/);
  assert.match(html, /material_evidence_weak/);
});

test("model config offers Flash 4.1 without rewriting its selected API name or filling blank config", () => {
 const view = require("../frontend/admin-model-config-view.js");
 const render = model => view.renderModelRoleConfig({ role: "main", title: "主模型", profiles: [{ id: "deepseek", provider: "deepseek" }], selectedId: "deepseek", editing: { provider: "deepseek", model }, escapeHtml: String });
 const html = render("deepseek-flash");
 assert.match(html, /value="deepseek-flash"[^>]*selected[^>]*>DeepSeek V4\.1 Flash/);
 assert.match(render(""), /value=""[^>]*selected[^>]*>未配置/);
});
