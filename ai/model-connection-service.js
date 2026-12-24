const { Result } = require("../shared/result.js");
const { recordConfiguredModelTokenUsage } = require("../shared/token-usage-service.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { resolveModelRequestUrl: modelRequestUrl } = require("./model-request-utils.js");

function createModelConnectionService({
  readRuntimeEnv = () => "",
  getModelConfig,
  getWebSearchConfig,
  appendAuditEvent
}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function testModelConnection(role = "main") {
    const normalizedRole = role === "qa" ? "qa" : "main";
    const config = getModelConfig(normalizedRole);
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    if (!apiKey && config.requiresApiKey !== false) {
      await audit.record("model.deepseek.test.failure", {
        actor: "系统",
        reason: "当前模型 API Key 未配置"
      });
      return Result.fail("当前模型 API Key 未配置", { role: normalizedRole, config });
    }

    const startedAt = Date.now();
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20000);
      const response = await fetch(modelRequestUrl(config), {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify(buildModelSmokeTestPayload(config.model))
      });
      clearTimeout(timeout);
      const latencyMs = Date.now() - startedAt;
      if (!response.ok) throw new Error(`模型 HTTP ${response.status}: ${await safeReadResponseText(response)}`);
      const payload = await response.json();
      await recordConfiguredModelTokenUsage(appendAuditEvent, config, {
        type: "其他",
        operation: `model_connection_test_${normalizedRole}`,
        usage: payload.usage,
        meta: { role: normalizedRole }
      });
      const reply = payload.choices?.[0]?.message?.content?.trim() || "";
      validateModelSmokeTestReply(reply);
      await audit.record("model.deepseek.test.success", {
        actor: "系统",
        model: config.model,
        latencyMs
      });
      return { ok: true, latencyMs, reply, role: normalizedRole, config };
    } catch (error) {
      await audit.record("model.deepseek.test.failure", {
        actor: "系统",
        model: config.model,
        reason: error.message
      });
      return Result.fail(error.message, { role: normalizedRole, config });
    }
  }

  async function testWebSearchConnection() {
    const config = getWebSearchConfig ? getWebSearchConfig() : {};
    const isBocha = String(config.provider || "").toLowerCase() === "bocha";
    const apiKey = isBocha
      ? (config.apiKey || readRuntimeEnv("WEB_SEARCH_API_KEY") || "")
      : (config.apiKey || readRuntimeEnv("WEB_SEARCH_API_KEY") || readRuntimeEnv("DEEPSEEK_API_KEY") || "");
    if (config.enabled === "0") return Result.fail("WebSearch 已禁用", { config });
    if (!apiKey) {
      await audit.record("model.web_search.test.failure", {
        actor: "系统",
        reason: "WebSearch API Key 未配置"
      });
      return Result.fail("WebSearch API Key 未配置", { config });
    }
    const startedAt = Date.now();
    if (isBocha) return testBochaWebSearchConnection(config, apiKey, startedAt);
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 25000);
      const response = await fetch(anthropicMessagesUrl(config), {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01"
        },
        body: JSON.stringify(buildWebSearchSmokeTestPayload(config))
      });
      clearTimeout(timeout);
      const latencyMs = Date.now() - startedAt;
      const text = await response.text();
      if (!response.ok) throw new Error(`WebSearch HTTP ${response.status}: ${text}`);
      const payload = JSON.parse(text);
      await recordConfiguredModelTokenUsage(appendAuditEvent, config, {
        fallbackProvider: "web_search",
        type: "联网检索",
        operation: "web_search_connection_test",
        usage: payload.usage,
        meta: { provider: config.provider || "", smokeTest: true }
      });
      const contentTypes = Array.isArray(payload.content) ? payload.content.map((item) => item.type).filter(Boolean) : [];
      if (!contentTypes.includes("web_search_tool_result")) {
        throw new Error(`WebSearch 未返回搜索结果块：${contentTypes.join(", ") || "无 content"}`);
      }
      const webSearchRequests = Number(payload.usage?.server_tool_use?.web_search_requests || 0);
      await audit.record("model.web_search.test.success", {
        actor: "系统",
        provider: config.provider || "deepseek",
        model: config.model,
        latencyMs,
        webSearchRequests
      });
      return { ok: true, latencyMs, contentTypes, webSearchRequests, config };
    } catch (error) {
      await audit.record("model.web_search.test.failure", {
        actor: "系统",
        provider: config.provider || "deepseek",
        model: config.model,
        reason: error.message
      });
      return Result.fail(error.message, { config });
    }
  }

  async function testBochaWebSearchConnection(config, apiKey, startedAt = Date.now()) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 25000);
      const response = await fetch(config.baseUrl || "https://api.bochaai.com/v1/web-search", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          query: "DeepSeek API web search",
          count: 3,
          freshness: "noLimit",
          summary: true
        })
      });
      clearTimeout(timeout);
      const latencyMs = Date.now() - startedAt;
      const text = await response.text();
      if (!response.ok) throw new Error(`Bocha HTTP ${response.status}: ${text.slice(0, 300)}`);
      const payload = JSON.parse(text);
      const count = countBochaResults(payload);
      if (!count) throw new Error("Bocha 未返回搜索结果");
      await audit.record("model.web_search.test.success", {
        actor: "系统",
        provider: "bocha",
        latencyMs,
        results: count
      });
      return { ok: true, latencyMs, results: count, config };
    } catch (error) {
      await audit.record("model.web_search.test.failure", {
        actor: "系统",
        provider: "bocha",
        reason: error.message
      });
      return Result.fail(error.message, { config });
    }
  }

  return { testModelConnection, testWebSearchConnection };
}

module.exports = { createModelConnectionService };

function buildModelSmokeTestPayload(model) {
  return {
    model,
    temperature: 0,
    max_tokens: 120,
    messages: [
      {
        role: "system",
        content: "你是模型连接测试器。请严格按用户要求简短回答。"
      },
      {
        role: "user",
        content: [
          "这是一次连接测试。",
          "请只回复：连接正常"
        ].join("\n")
      }
    ]
  };
}

function buildWebSearchSmokeTestPayload(config = {}) {
  return {
    model: config.model || "deepseek-v4-flash",
    max_tokens: 512,
    tools: [
      {
        type: config.tool || "web_search_20250305",
        name: "web_search",
        max_uses: Number(config.maxUses || 1)
      }
    ],
    messages: [
      {
        role: "user",
        content: "请联网搜索并用一句话回答：DeepSeek API 是否支持 web_search_20250305？"
      }
    ]
  };
}

function countBochaResults(payload = {}) {
  const candidates = [
    payload?.data?.webPages?.value,
    payload?.data?.webPages?.results,
    payload?.data?.results,
    payload?.data?.items,
    payload?.webPages?.value,
    payload?.results,
    payload?.items
  ];
  const result = candidates.find((item) => Array.isArray(item));
  return result ? result.length : 0;
}

function validateModelSmokeTestReply(reply) {
  const value = String(reply || "").trim();
  if (!value) throw new Error("模型返回为空");
}

async function safeReadResponseText(response) {
  try {
    return String(await response.text()).slice(0, 500);
  } catch {
    return "";
  }
}

function anthropicMessagesUrl(config = {}) {
  const url = String(config.baseUrl || "").replace(/\/+$/, "");
  return /\/messages(?:\?.*)?$/.test(url) ? url : `${url}/messages`;
}
