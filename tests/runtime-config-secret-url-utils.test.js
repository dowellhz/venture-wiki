"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isMaskedSecretValue, maskSecret, resolveMaskedSecret } = require("../shared/runtime-config/secret.js");
const {
  normalizeAnthropicMessagesUrl,
  normalizeBaseUrl,
  normalizeChatCompletionsUrl,
  normalizeDirectBingBaseUrls,
  normalizeWebSearchBaseUrl
} = require("../shared/runtime-config/url-utils.js");

test("runtime config secret helpers distinguish real masked and empty values", () => {
  assert.equal(maskSecret(""), "未配置");
  assert.equal(maskSecret("short-key"), "sh***");
  assert.equal(maskSecret("1234567890-secret"), "123456...cret");
  assert.equal(resolveMaskedSecret("", "current"), "");
  assert.equal(resolveMaskedSecret("cu***", "current"), "current");
  assert.equal(resolveMaskedSecret("prefix...suffix", "current"), "current");
  assert.equal(resolveMaskedSecret("replacement", "current"), "replacement");
  assert.equal(isMaskedSecretValue("", "current"), true);
  assert.equal(isMaskedSecretValue(maskSecret("current"), "current"), true);
  assert.equal(isMaskedSecretValue("ab***", ""), true);
  assert.equal(isMaskedSecretValue("replacement", "current"), false);
});

test("runtime config URL helpers normalize model and search endpoints", () => {
  assert.equal(normalizeBaseUrl("https://api.example/v1/chat/completions/"), "https://api.example/v1");
  assert.equal(normalizeChatCompletionsUrl(""), "");
  assert.equal(normalizeChatCompletionsUrl("https://api.example/v1"), "https://api.example/v1/chat/completions");
  assert.equal(normalizeChatCompletionsUrl("https://api.example/v1/chat/completions?x=1"), "https://api.example/v1/chat/completions?x=1");
  assert.equal(normalizeAnthropicMessagesUrl(""), "");
  assert.equal(normalizeAnthropicMessagesUrl("https://api.example/v1/"), "https://api.example/v1/messages");
  assert.equal(normalizeAnthropicMessagesUrl("https://api.example/v1/messages?x=1"), "https://api.example/v1/messages?x=1");
  assert.equal(normalizeWebSearchBaseUrl("", "bocha"), "https://api.bochaai.com/v1/web-search");
  assert.equal(normalizeWebSearchBaseUrl("https://api.bochaai.com/v1/web-search", "deepseek"), "https://api.deepseek.com/anthropic/v1/messages");
  assert.equal(normalizeWebSearchBaseUrl("https://api.deepseek.com/v1/web-search/messages", "deepseek"), "https://api.deepseek.com/anthropic/v1/messages");
  assert.equal(normalizeWebSearchBaseUrl("https://custom.example/v1", "deepseek"), "https://custom.example/v1/messages");
});

test("direct Bing URL normalization removes paths invalid values and duplicates", () => {
  assert.deepEqual(normalizeDirectBingBaseUrls("bad-url https://www.bing.com/search https://BING.com/path", "https://preferred.example/a?q=1"), [
    "https://preferred.example",
    "https://www.bing.com",
    "https://bing.com",
    "https://cn.bing.com"
  ]);
  assert.deepEqual(normalizeDirectBingBaseUrls(), ["https://www.bing.com", "https://cn.bing.com"]);
});
