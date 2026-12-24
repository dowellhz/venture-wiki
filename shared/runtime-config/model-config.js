const { DEFAULT_OPEN_DEEP_RESEARCH_ASSISTANT_ID } = require("./constants.js");
const { maskSecret } = require("./secret.js");
const { normalizeChatCompletionsUrl } = require("./url-utils.js");

function getModelConfig(crawlerConfig = null, role = "main") {
  if (typeof crawlerConfig === "string") {
    role = crawlerConfig;
    crawlerConfig = null;
  }
  const modelConfig = getActiveModelProfile({ includeSecret: true, role });
  const config = {
    provider: modelConfig.providerLabel || modelConfig.provider || "DeepSeek",
    providerId: modelConfig.provider || "deepseek",
    id: modelConfig.id,
    displayName: modelConfig.displayName || modelConfig.id,
    model: modelConfig.model || "chat",
    baseUrl: normalizeChatCompletionsUrl(modelConfig.baseUrl || "https://api.deepseek.com/chat/completions"),
    apiFormat: modelConfig.apiFormat || "openai-compatible",
    apiKeyConfigured: Boolean(modelConfig.apiKey) || modelConfig.requiresApiKey === false,
    apiKeyMask: maskSecret(modelConfig.apiKey || ""),
    tokenStorage: modelConfig.apiKey ? `.env:${modelConfig.id}` : (modelConfig.requiresApiKey === false ? "无需 API Key" : "未配置"),
    enabledForIngestion: Boolean(modelConfig.apiKey) || modelConfig.requiresApiKey === false,
    profiles: getEditableModelProfiles().profiles,
    activeId: getActiveModelProfile({ includeSecret: true, role: "main" }).id,
    qaActiveId: getActiveModelProfile({ includeSecret: true, role: "qa" }).id,
    role,
    ...(crawlerConfig ? { crawler: crawlerConfig } : {})
  };
  Object.defineProperty(config, "apiKey", { value: modelConfig.apiKey || "", enumerable: false });
  Object.defineProperty(config, "requiresApiKey", { value: modelConfig.requiresApiKey !== false, enumerable: false });
  return config;
}

function getDefaultModelProfiles() {
  return [
    { id: "deepseek", provider: "deepseek", providerLabel: "DeepSeek", displayName: "DeepSeek", baseUrl: process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com/chat/completions", model: normalizeModelName("deepseek", process.env.DEEPSEEK_MODEL || "deepseek-v4-flash"), apiKey: process.env.DEEPSEEK_API_KEY || "", apiFormat: "openai-compatible", requiresApiKey: true },
    { id: "minimax", provider: "minimax", providerLabel: "MiniMax", displayName: "MiniMax M2.7", baseUrl: process.env.MINIMAX_BASE_URL || "https://api.minimaxi.com/v1/chat/completions", model: process.env.MINIMAX_MODEL || "MiniMax-M2.7", apiKey: process.env.MINIMAX_API_KEY || "", apiFormat: "openai-compatible", requiresApiKey: true },
    { id: "openai", provider: "openai", providerLabel: "OpenAI", displayName: "OpenAI GPT-4o", baseUrl: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1/chat/completions", model: process.env.OPENAI_MODEL || "gpt-4o", apiKey: process.env.OPENAI_API_KEY || "", apiFormat: "openai-compatible", requiresApiKey: true },
    { id: "ollama", provider: "ollama", providerLabel: "Ollama", displayName: "Ollama", baseUrl: process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434/v1/chat/completions", model: process.env.OLLAMA_MODEL || "llama3.1", apiKey: process.env.OLLAMA_API_KEY || "", apiFormat: "openai-compatible", requiresApiKey: false },
    { id: "local-openai", provider: "local-openai", providerLabel: "本地 OpenAI 兼容", displayName: "本地 OpenAI 兼容", baseUrl: process.env.LOCAL_OPENAI_BASE_URL || "http://127.0.0.1:8000/v1/chat/completions", model: process.env.LOCAL_OPENAI_MODEL || "gemma-4-e4b-it-4bit", apiKey: process.env.LOCAL_OPENAI_API_KEY || "", apiFormat: "openai-compatible", requiresApiKey: false },
    { id: "custom", provider: "custom", providerLabel: "其他", displayName: "其他 OpenAI 兼容", baseUrl: process.env.CUSTOM_MODEL_BASE_URL || "https://api.openai.com/v1/chat/completions", model: process.env.CUSTOM_MODEL_NAME || "custom-model", apiKey: process.env.CUSTOM_MODEL_API_KEY || "", apiFormat: "openai-compatible", requiresApiKey: true }
  ];
}

function getStoredModelProfiles() {
  const defaults = getDefaultModelProfiles();
  const byId = new Map(defaults.map((item) => [item.id, item]));
  try {
    const parsed = JSON.parse(process.env.WIKI_MODEL_PROFILES || "[]");
    if (Array.isArray(parsed)) {
      for (const raw of parsed) {
        const normalized = normalizeModelProfile(raw, byId.get(raw?.id));
        if (normalized.id) byId.set(normalized.id, normalized);
      }
    }
  } catch {}
  return Array.from(byId.values());
}

function getActiveModelProfile({ includeSecret = false, role = "main" } = {}) {
  const profiles = getStoredModelProfiles();
  const activeId = role === "qa"
    ? (process.env.WIKI_QA_MODEL_ID || process.env.WIKI_ACTIVE_MODEL_ID || process.env.SELECTED_AI_MODEL_ID || "deepseek")
    : (process.env.WIKI_ACTIVE_MODEL_ID || process.env.SELECTED_AI_MODEL_ID || "deepseek");
  const active = profiles.find((item) => item.id === activeId) || profiles[0] || getDefaultModelProfiles()[0];
  return includeSecret ? active : maskModelProfile(active);
}

function getEditableModelProfiles() {
  const active = getActiveModelProfile({ includeSecret: true, role: "main" });
  const qaActive = getActiveModelProfile({ includeSecret: true, role: "qa" });
  return {
    activeId: active.id,
    qaActiveId: qaActive.id,
    profiles: getStoredModelProfiles().map(maskModelProfile),
    options: getDefaultModelProfiles().map((item) => ({
      id: item.id,
      provider: item.provider,
      providerLabel: item.providerLabel,
      displayName: item.displayName,
      baseUrl: item.baseUrl,
      model: item.model,
      apiFormat: item.apiFormat,
      requiresApiKey: item.requiresApiKey
    }))
  };
}

function normalizeModelProfile(raw = {}, fallback = {}) {
  const id = String(raw.id || fallback.id || "").trim();
  if (!id) return {};
  const provider = String(raw.provider || fallback.provider || id).trim();
  const providerLabel = String(raw.providerLabel || fallback.providerLabel || provider).trim();
  const apiKey = String(raw.apiKey || fallback.apiKey || "").trim();
  return {
    id,
    provider,
    providerLabel,
    displayName: providerLabel || provider,
    baseUrl: normalizeChatCompletionsUrl(String(raw.baseUrl || fallback.baseUrl || "").trim()),
    model: normalizeModelName(provider, raw.model || fallback.model || ""),
    apiKey,
    apiFormat: String(raw.apiFormat || fallback.apiFormat || "openai-compatible").trim(),
    requiresApiKey: raw.requiresApiKey === false || fallback.requiresApiKey === false ? false : true
  };
}

function normalizeModelName(provider, value) {
  const normalized = String(value || "").trim();
  if (String(provider || "").toLowerCase() !== "deepseek") return normalized;
  const aliases = {
    "deepseek-pro": "deepseek-v4-pro",
    "deepseek-chat": "deepseek-v4-flash"
  };
  return aliases[normalized] || normalized || "deepseek-v4-flash";
}

function maskModelProfile(profile = {}) {
  return {
    id: profile.id,
    provider: profile.provider,
    providerLabel: profile.providerLabel,
    displayName: profile.displayName,
    baseUrl: profile.baseUrl,
    model: profile.model,
    apiFormat: profile.apiFormat,
    requiresApiKey: profile.requiresApiKey !== false,
    apiKeyConfigured: Boolean(profile.apiKey) || profile.requiresApiKey === false,
    apiKeyMask: profile.apiKey ? maskSecret(profile.apiKey) : "未配置"
  };
}

function parseProfiles(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed.map((item) => normalizeModelProfile(item, item)).filter((item) => item.id) : [];
  } catch {
    return [];
  }
}

function profilesFindByProvider(profiles = [], provider = "") {
  return profiles.find((item) => item.provider === provider || item.id === provider) || null;
}

function getOpenDeepResearchAssistantId(value = process.env.OPEN_DEEP_RESEARCH_ASSISTANT_ID) {
  const configured = String(value || "").trim();
  return configured || DEFAULT_OPEN_DEEP_RESEARCH_ASSISTANT_ID;
}

module.exports = {
  getActiveModelProfile,
  getDefaultModelProfiles,
  getEditableModelProfiles,
  getModelConfig,
  getOpenDeepResearchAssistantId,
  getStoredModelProfiles,
  maskModelProfile,
  normalizeModelName,
  normalizeModelProfile,
  parseProfiles,
  profilesFindByProvider
};
