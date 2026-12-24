"use strict";

const { normalizeChatCompletionsUrl } = require("../shared/runtime-config/url-utils.js");

function normalizeModelMessages(messages, prompt) {
  const values = Array.isArray(messages) ? messages : [];
  const normalized = values.map((item) => ({
    role: ["system", "user", "assistant"].includes(item?.role) ? item.role : "user",
    content: String(item?.content || "")
  })).filter((item) => item.content.trim());
  if (normalized.length) return normalized;
  return [{ role: "user", content: String(prompt || "") }];
}

function resolveModelRequestUrl(config = {}) {
  return normalizeChatCompletionsUrl(config.baseUrl);
}

module.exports = { normalizeModelMessages, resolveModelRequestUrl };
