function getConfiguredFeishuConnection(connections = [], index = null) {
  if (!connections.length) return {};
  if (Number.isFinite(Number(index))) return connections[Number(index)] || {};
  return connections.find((item) => String(item.enabled || "") === "1") || connections[0] || {};
}

function getConfiguredFeishuConnectionsForBroadcast(connections = []) {
  if (!connections.length) return [{ index: null, config: getConfiguredFeishuConnection() }];
  return connections
    .map((config, index) => ({ index, config }))
    .filter(({ config }) => {
      const enabled = String(config.enabled || "").trim();
      return enabled === "1" || enabled.toLowerCase() === "true" || Boolean(config.appId && config.appSecret);
    });
}

function getFeishuConfig(options = {}) {
  const connections = Array.isArray(options.connections) ? options.connections : [];
  const fallback = options.fallback || {};
  const configured = getConfiguredFeishuConnection(connections, options.connectionIndex);
  const appId = String(configured.appId || fallback.appId || "").trim();
  const appSecret = String(configured.appSecret || fallback.appSecret || "").trim();
  const verificationToken = String(configured.verificationToken || fallback.verificationToken || "").trim();
  const explicitEnabled = String(configured.enabled || fallback.enabled || "").trim();
  const enabled = explicitEnabled === "1" || explicitEnabled.toLowerCase() === "true" || Boolean(verificationToken || (appId && appSecret));
  return {
    id: configured.id || fallback.id || configured.name || fallback.name || "default",
    name: configured.name || fallback.name || "默认飞书",
    enabled,
    appId,
    appSecret,
    verificationToken,
    canDownloadFiles: Boolean(appId && appSecret),
    defaultCompanyName: String(configured.defaultCompanyName || fallback.defaultCompanyName || "").trim(),
    baseUrl: String(configured.baseUrl || fallback.baseUrl || "https://open.feishu.cn").replace(/\/+$/, ""),
    testReceiveIdType: normalizeReceiveIdType(configured.testReceiveIdType || fallback.testReceiveIdType || "open_id"),
    testReceiveId: String(configured.testReceiveId || fallback.testReceiveId || "").trim()
  };
}

function normalizeReceiveIdType(value) {
  const type = String(value || "").trim().toLowerCase();
  return ["open_id", "chat_id", "user_id", "email"].includes(type) ? type : "open_id";
}

module.exports = {
  getConfiguredFeishuConnection,
  getConfiguredFeishuConnectionsForBroadcast,
  getFeishuConfig,
  normalizeReceiveIdType
};
