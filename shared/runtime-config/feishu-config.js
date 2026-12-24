const { parseJsonArray, normalizeToggle, slugifyFeishuId } = require("./normalizers.js");
const { maskSecret } = require("./secret.js");

function getFeishuConfig() {
  const connections = getRawFeishuConnections();
  const active = connections.find((item) => item.enabled === "1") || connections[0] || {};
  const appId = active.appId || process.env.FEISHU_APP_ID || "";
  const appSecret = active.appSecret || process.env.FEISHU_APP_SECRET || "";
  const verificationToken = active.verificationToken || process.env.FEISHU_VERIFICATION_TOKEN || "";
  const subscriptionMode = active.subscriptionMode || process.env.FEISHU_SUBSCRIPTION_MODE || "";
  const enabled = active.enabled || process.env.FEISHU_ENABLED || "";
  return {
    id: active.id || "",
    name: active.name || "默认飞书",
    enabled: enabled || (appId && appSecret ? "1" : ""),
    appIdConfigured: Boolean(appId),
    appIdMask: maskSecret(appId),
    appSecretConfigured: Boolean(appSecret),
    appSecretMask: maskSecret(appSecret),
    verificationTokenConfigured: Boolean(verificationToken),
    verificationTokenMask: maskSecret(verificationToken),
    subscriptionMode,
    defaultCompanyName: active.defaultCompanyName || process.env.FEISHU_DEFAULT_COMPANY || "",
    baseUrl: active.baseUrl || process.env.FEISHU_BASE_URL || "https://open.feishu.cn",
    connections: connections.map(maskFeishuConnection)
  };
}

function getFeishuIntentModelConfig(modelConfig = null) {
  const config = modelConfig || require("./model-config.js").getModelConfig();
  return {
    apiKey: process.env.FEISHU_INTENT_API_KEY || config.apiKey || "",
    model: process.env.FEISHU_INTENT_MODEL || config.model || process.env.DEEPSEEK_MODEL || "deepseek-chat",
    baseUrl: process.env.FEISHU_INTENT_BASE_URL || config.baseUrl || "https://api.deepseek.com"
  };
}

function getRawFeishuConnections() {
  const parsed = parseJsonArray(process.env.WIKI_FEISHU_CONNECTIONS);
  const normalized = parsed.map((item, index) => normalizeFeishuConnection(item, index)).filter((item) => item.id);
  if (normalized.length) return normalized;
  const appId = process.env.FEISHU_APP_ID || "";
  const appSecret = process.env.FEISHU_APP_SECRET || "";
  const verificationToken = process.env.FEISHU_VERIFICATION_TOKEN || "";
  const enabled = process.env.FEISHU_ENABLED || "";
  if (!appId && !appSecret && !verificationToken && !enabled) return [];
  return [normalizeFeishuConnection({
    id: "default",
    name: process.env.FEISHU_NAME || "默认飞书",
    enabled: enabled || (appId && appSecret ? "1" : ""),
    appId,
    appSecret,
    verificationToken,
    subscriptionMode: process.env.FEISHU_SUBSCRIPTION_MODE || "",
    defaultCompanyName: process.env.FEISHU_DEFAULT_COMPANY || "",
    baseUrl: process.env.FEISHU_BASE_URL || "https://open.feishu.cn",
    testReceiveIdType: process.env.FEISHU_TEST_RECEIVE_ID_TYPE || "open_id"
  }, 0)];
}

function normalizeFeishuConnection(raw = {}, index = 0) {
  const name = String(raw.name || raw.displayName || (index === 0 ? "默认飞书" : `飞书 ${index + 1}`)).trim();
  const appId = String(raw.appId || "").trim();
  const id = String(raw.id || slugifyFeishuId(name || appId || `feishu-${index + 1}`)).trim();
  return {
    id,
    name,
    enabled: normalizeToggle(raw.enabled, appId ? "1" : "0"),
    appId,
    appSecret: String(raw.appSecret || "").trim(),
    verificationToken: String(raw.verificationToken || "").trim(),
    subscriptionMode: String(raw.subscriptionMode || "").trim(),
    defaultCompanyName: String(raw.defaultCompanyName || "").trim(),
    baseUrl: String(raw.baseUrl || "https://open.feishu.cn").trim(),
    testReceiveIdType: String(raw.testReceiveIdType || "open_id").trim(),
    testReceiveId: String(raw.testReceiveId || "").trim()
  };
}

function maskFeishuConnection(connection = {}) {
  return {
    id: connection.id,
    name: connection.name,
    enabled: connection.enabled,
    appIdConfigured: Boolean(connection.appId),
    appIdMask: maskSecret(connection.appId || ""),
    appSecretConfigured: Boolean(connection.appSecret),
    appSecretMask: maskSecret(connection.appSecret || ""),
    verificationTokenConfigured: Boolean(connection.verificationToken),
    verificationTokenMask: maskSecret(connection.verificationToken || ""),
    subscriptionMode: connection.subscriptionMode,
    defaultCompanyName: connection.defaultCompanyName,
    baseUrl: connection.baseUrl,
    testReceiveIdType: connection.testReceiveIdType,
    testReceiveId: connection.testReceiveId
  };
}

module.exports = {
  getFeishuConfig,
  getFeishuIntentModelConfig,
  getRawFeishuConnections,
  maskFeishuConnection,
  normalizeFeishuConnection
};
