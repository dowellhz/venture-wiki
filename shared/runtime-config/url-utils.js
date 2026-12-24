function normalizeChatCompletionsUrl(value) {
  const normalized = normalizeBaseUrl(value);
  if (!normalized) return "";
  return /\/chat\/completions(?:\?.*)?$/.test(normalized) ? normalized : `${normalized}/chat/completions`;
}

function normalizeAnthropicMessagesUrl(value) {
  const normalized = String(value || "").replace(/\/+$/, "");
  if (!normalized) return "";
  return /\/messages(?:\?.*)?$/.test(normalized) ? normalized : `${normalized}/messages`;
}

function normalizeWebSearchBaseUrl(value, provider = "deepseek") {
  const normalizedProvider = String(provider || "deepseek").toLowerCase();
  const normalized = String(value || "").replace(/\/+$/, "");
  if (normalizedProvider === "bocha") return normalized || "https://api.bochaai.com/v1/web-search";
  if (isLegacyBochaWebSearchUrl(normalized) || isLegacyDeepseekWebSearchUrl(normalized)) {
    return "https://api.deepseek.com/anthropic/v1/messages";
  }
  return normalizeAnthropicMessagesUrl(normalized || "https://api.deepseek.com/anthropic/v1/messages");
}

function normalizeDirectBingBaseUrls(value = "", preferred = "") {
  const values = [
    preferred,
    ...String(value || "").split(/[\s,]+/)
  ].map((item) => String(item || "").trim()).filter(Boolean);
  if (!values.length) values.push("https://www.bing.com");
  values.push("https://cn.bing.com");
  const normalized = [];
  const seen = new Set();
  for (const raw of values) {
    let origin = "";
    try {
      const url = new URL(raw);
      url.pathname = "";
      url.search = "";
      url.hash = "";
      origin = url.toString().replace(/\/$/, "");
    } catch {
      continue;
    }
    const key = origin.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(origin);
  }
  return normalized;
}

function isLegacyBochaWebSearchUrl(value) {
  return /^https?:\/\/api\.bochaai\.com\/v1\/web-search(?:\/messages)?(?:\?.*)?$/i.test(String(value || ""));
}

function isLegacyDeepseekWebSearchUrl(value) {
  return /^https?:\/\/api\.deepseek\.com\/v1\/web-search(?:\/messages)?(?:\?.*)?$/i.test(String(value || ""));
}

function normalizeBaseUrl(value) {
  return String(value || "").replace(/\/chat\/completions\/?$/i, "").replace(/\/+$/, "");
}

module.exports = {
  normalizeAnthropicMessagesUrl,
  normalizeBaseUrl,
  normalizeChatCompletionsUrl,
  normalizeDirectBingBaseUrls,
  normalizeWebSearchBaseUrl
};
