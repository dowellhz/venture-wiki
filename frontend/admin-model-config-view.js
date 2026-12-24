(function initWikiAdminModelConfigView(global) {
  const utils = global.WikiAdminViewUtils || (typeof require === "function" ? require("./admin-view-utils.js") : {});
  const {
    renderOption,
    secretInputAttrs,
    normalizeOptionValue,
    normalizeEndpointUrlForView,
    formatModelTestResult,
    formatWebSearchTestResult
  } = utils;

  function renderModelConfigForm({ modelConfig, runtimeConfig, modelTestResult, webSearchTestResult, escapeHtml }) {
    const model = runtimeConfig?.model || modelConfig || {};
    const profiles = normalizeModelProfiles(model);
    const activeId = normalizeOptionValue(model.activeId || profiles[0]?.id || "deepseek-main");
    const qaActiveId = normalizeOptionValue(model.qaActiveId || "deepseek-qa");
    const mainProfile = profiles.find((item) => item.id === activeId) || profiles.find((item) => item.provider === "deepseek") || profiles[0] || {};
    const qaProfile = profiles.find((item) => item.id === qaActiveId) || profiles.find((item) => item.id === "deepseek") || mainProfile;
    return `
      <div class="model-config-sections">
        ${renderModelStatusOverview({ runtimeConfig, modelTestResult, webSearchTestResult, escapeHtml })}
        ${renderModelRoleConfig({
          role: "main",
          title: "主模型配置",
          description: "用于入库抽取、草稿生成、企业资料更新。",
          profiles,
          selectedId: mainProfile.provider || activeId,
          editing: mainProfile,
          testResult: modelTestResult?.main || null,
          escapeHtml
        })}
        ${renderModelRoleConfig({
          role: "qa",
          title: "Agentic QA 模型配置",
          description: "用于飞书/网页问答里的意图判断、检索扩展和最终回答。",
          profiles,
          selectedId: qaProfile.provider || qaActiveId,
          editing: qaProfile,
          testResult: modelTestResult?.qa || null,
          escapeHtml
        })}
        <div class="model-actions model-config-save-actions">
          <button class="primary-button" type="button" data-save-runtime-config="model">保存模型设置</button>
        </div>
      </div>
    `;
  }

  function renderModelStatusOverview({ runtimeConfig, modelTestResult, webSearchTestResult, escapeHtml }) {
    return `
      <div class="model-status-panel">
        <div class="model-status-item"><span>主模型状态</span><strong>${escapeHtml(formatModelTestResult(modelTestResult?.main || null) || "未测试")}</strong></div>
        <div class="model-status-item"><span>Agentic QA 状态</span><strong>${escapeHtml(formatModelTestResult(modelTestResult?.qa || null) || "未测试")}</strong></div>
        <div class="model-status-item"><span>WebSearch 状态</span><strong>${escapeHtml(formatWebSearchTestResult(webSearchTestResult) || "未测试")}</strong></div>
        <div class="model-status-item"><span>配置一致性</span><strong>${escapeHtml(runtimeConfig?.consistency?.ok ? "正常" : "需检查")}</strong></div>
      </div>
      ${renderRuntimeConfigConsistency(runtimeConfig?.consistency, escapeHtml)}
    `;
  }

  function renderModelRoleConfig({ role, title, description, profiles, selectedId, editing, testResult, escapeHtml }) {
    const prefix = role === "qa" ? "Qa" : "Main";
    const selectId = role === "qa" ? "runtimeQaModelSelect" : "runtimeMainModelSelect";
    return `
      <div class="model-role-card">
        <div class="model-role-head">
          <div class="model-card-title">
            <span class="model-card-icon">${role === "qa" ? "✦" : "□"}</span>
            <div><strong>${escapeHtml(title)}</strong><span class="muted">${escapeHtml(description)}</span></div>
          </div>
          <span class="${editing.apiKeyConfigured ? "status-badge saved" : "status-badge warning"}">${editing.apiKeyConfigured ? "已配置" : "未配置"}</span>
        </div>
        <div class="runtime-config-form model-primary-settings">
          <label>模型来源
            <select id="${selectId}" data-runtime-model-role="${escapeHtml(role)}">
              ${modelProviderOptionsForProfiles(profiles).map((profile) => renderOption(profile.provider, modelProviderLabel(profile), selectedId, escapeHtml)).join("")}
            </select>
          </label>
          <label>模型名称
            <select id="runtime${prefix}ModelNameSelect" data-runtime-model-name-role="${escapeHtml(role)}">
              ${renderOption("", "未配置", editing.model || "", escapeHtml)}
              ${modelNameOptionsForProfile(editing).map((name) => renderOption(name, name === "deepseek-flash" ? "DeepSeek V4.1 Flash (deepseek-flash)" : name, editing.model || "", escapeHtml)).join("")}
            </select>
          </label>
        </div>
        <details class="compact-settings-details model-connection-details">
          <summary><span>连接设置</span><span>URL、API Key 与连接测试</span></summary>
          <div class="runtime-config-form compact-config-form">
            <label>URL
              <input id="runtime${prefix}BaseUrlInput" type="url" value="${escapeHtml(normalizeEndpointUrlForView(editing.baseUrl || ""))}" autocomplete="off" />
            </label>
            <label>API Key
              <input id="runtime${prefix}SecretInput" type="text" value="${escapeHtml(editing.apiKeyConfigured ? editing.apiKeyMask : "")}" data-current-mask="${escapeHtml(editing.apiKeyConfigured ? editing.apiKeyMask : "")}" ${secretInputAttrs()} />
            </label>
          </div>
          <div class="model-actions">
            <button class="ghost-button" type="button" data-model-test-role="${escapeHtml(role)}">${role === "qa" ? "测试 Agentic QA 模型" : "测试主模型"}</button>
            <span class="muted">${escapeHtml(formatModelTestResult(testResult))}</span>
          </div>
        </details>
      </div>
    `;
  }

  function renderRuntimeConfigConsistency(consistency, escapeHtml) {
    if (!consistency) return "";
    if (consistency.ok) return `<div class="runtime-config-consistency ok">配置文件与当前运行时一致</div>`;
    const issues = (consistency.issues || []).slice(0, 5);
    return `
      <div class="runtime-config-consistency warning">
        <strong>配置文件与当前运行时不一致</strong>
        ${issues.length ? `<ul>${issues.map((item) => `<li>${escapeHtml(item.message || item.key || "配置不一致")}</li>`).join("")}</ul>` : ""}
      </div>
    `;
  }

  function normalizeModelProfiles(model = {}) {
    const source = Array.isArray(model.profiles) && model.profiles.length
      ? model.profiles
      : (Array.isArray(model.options) && model.options.length ? model.options : [model]);
    const normalized = source.map((profile, index) => normalizeModelProfileForView(profile, index)).filter((profile) => profile.id);
    return normalized.length ? normalized : [normalizeModelProfileForView({ id: "deepseek", providerLabel: "DeepSeek", displayName: "DeepSeek", model: "deepseek-v4-flash", baseUrl: "https://api.deepseek.com/chat/completions" }, 0)];
  }

  function normalizeModelProfileForView(profile = {}, index = 0) {
    const id = normalizeOptionValue(profile.id || profile.provider || profile.providerId || (index === 0 ? "deepseek" : ""));
    const providerLabel = normalizeOptionValue(profile.providerLabel || profile.provider || profile.providerId || id);
    return {
      ...profile,
      id,
      providerLabel,
      displayName: providerLabel || id,
      model: normalizeOptionValue(profile.model || ""),
      baseUrl: normalizeOptionValue(profile.baseUrl || ""),
      apiKeyMask: normalizeOptionValue(profile.apiKeyMask || ""),
      apiKeyConfigured: Boolean(profile.apiKeyConfigured),
      requiresApiKey: profile.requiresApiKey !== false
    };
  }

  function modelProviderOptionsForProfiles(profiles = []) {
    const byProvider = new Map();
    profiles.forEach((profile) => {
      const provider = normalizeOptionValue(profile.provider || profile.id);
      if (!provider || byProvider.has(provider)) return;
      byProvider.set(provider, { ...profile, provider });
    });
    return Array.from(byProvider.values());
  }

  function modelProviderLabel(profile = {}) {
    return normalizeOptionValue(profile.providerLabel || profile.provider || profile.id);
  }

  function modelNameOptionsForProfile(profile = {}) {
    const provider = normalizeOptionValue(profile.provider || profile.id).toLowerCase();
    const current = normalizeModelNameForView(provider, profile.model);
    const optionsByProvider = {
      deepseek: ["deepseek-flash", "deepseek-v4-flash", "deepseek-v4-pro"],
      minimax: [
        "MiniMax-M3",
        "MiniMax-M2.7",
        "MiniMax-M2.7-highspeed",
        "MiniMax-M2.5",
        "MiniMax-M2.5-highspeed",
        "MiniMax-M2.1",
        "MiniMax-M2.1-highspeed",
        "MiniMax-M2"
      ],
      openai: [
        "gpt-5.6",
        "gpt-5.6-sol",
        "gpt-5.6-terra",
        "gpt-5.6-luna",
        "gpt-4o",
        "gpt-4.1",
        "gpt-4.1-mini",
        "gpt-4o-mini"
      ],
      ollama: [
        "qwen3.5",
        "gemma4",
        "qwen3",
        "gpt-oss",
        "deepseek-r1",
        "llama4",
        "llama3.1",
        "qwen2.5",
        "mistral",
        "gemma2"
      ],
      "local-openai": ["gemma-4-e4b-it-4bit", "qwen2.5", "llama3.1"],
      custom: [current || "custom-model", "custom-model"]
    };
    const base = optionsByProvider[provider] || optionsByProvider[profile.id] || [current || "custom-model"];
    if (["deepseek"].includes(provider)) return base;
    return Array.from(new Set([current, ...base].filter(Boolean)));
  }

  function normalizeModelNameForView(provider, value) {
    const normalized = normalizeOptionValue(value);
    if (provider !== "deepseek") return normalized;
    return {
      "deepseek-pro": "deepseek-v4-pro",
      "deepseek-chat": "deepseek-v4-flash"
    }[normalized] || normalized || "deepseek-v4-flash";
  }

  const api = {
    renderModelConfigForm,
    renderModelStatusOverview,
    renderModelRoleConfig,
    renderRuntimeConfigConsistency
  };
  global.WikiAdminModelConfigView = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
