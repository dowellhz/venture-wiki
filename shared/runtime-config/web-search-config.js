const { maskSecret } = require("./secret.js");
const { normalizeWebSearchBaseUrl } = require("./url-utils.js");

function getWebSearchConfig() {
  const provider = process.env.WEB_SEARCH_PROVIDER || "deepseek";
  const normalizedProvider = String(provider || "deepseek").toLowerCase();
  const apiKey = normalizedProvider === "bocha"
    ? (process.env.WEB_SEARCH_API_KEY || "")
    : (process.env.WEB_SEARCH_API_KEY || process.env.DEEPSEEK_API_KEY || "");
  const enabled = process.env.WEB_SEARCH_ENABLED || "";
  const defaultBaseUrl = normalizedProvider === "bocha"
    ? "https://api.bochaai.com/v1/web-search"
    : "https://api.deepseek.com/anthropic/v1/messages";
  const config = {
    enabled: enabled || (apiKey ? "1" : ""),
    provider: normalizedProvider,
    providerLabel: normalizedProvider === "bocha" ? "Bocha" : normalizedProvider === "deepseek" ? "DeepSeek" : provider,
    model: process.env.WEB_SEARCH_MODEL || "deepseek-v4-flash",
    baseUrl: normalizeWebSearchBaseUrl(process.env.WEB_SEARCH_BASE_URL || defaultBaseUrl, normalizedProvider),
    apiFormat: normalizedProvider === "bocha" ? "bocha-web-search" : "anthropic-compatible",
    tool: process.env.WEB_SEARCH_TOOL || "web_search_20250305",
    maxUses: Number(process.env.WEB_SEARCH_MAX_USES || 1),
    apiKeyConfigured: Boolean(apiKey),
    apiKeyMask: maskSecret(apiKey)
  };
  Object.defineProperty(config, "apiKey", { value: apiKey, enumerable: false });
  return config;
}

module.exports = {
  getWebSearchConfig
};
