"use strict";

function createFeishuLongConnectionService({
  connector,
  appendAuditEvent,
  sdk = null,
  logger = console,
  getFeishuConnections = () => []
}) {
  const clients = new Map();

  function getConfigs() {
    const configured = getFeishuConnections();
    if (!Array.isArray(configured)) return [];
    if (configured.length) {
      return configured.map((item, index) => normalizeConnectionConfig(item, index)).filter((item) => item.id);
    }
    return [];
  }

  function getStatus() {
    const configs = getConfigs();
    const connections = configs.map((config) => {
      const runtime = clients.get(config.id);
      const wsStatus = runtime?.client?.getConnectionStatus?.();
      const state = wsStatus?.state || (runtime?.started ? "starting" : "idle");
      return {
        id: config.id,
        name: config.name,
        index: config.index,
        enabled: Boolean(config.enabled && config.longConnectionEnabled),
        state,
        connectionReady: Boolean(config.enabled && config.longConnectionEnabled && state === "connected"),
        status: config.longConnectionEnabled && runtime?.started ? mapStateLabel(state) : "未启用",
        lastEventAt: runtime?.lastEventAt || "",
        lastError: runtime?.lastError || ""
      };
    });
    const activeConnections = connections.filter((item) => item.enabled);
    const connected = activeConnections.filter((item) => item.state === "connected").length;
    const failed = activeConnections.find((item) => item.lastError || item.state === "failed");
    return {
      name: "飞书长连接",
      status: activeConnections.length ? (connected === activeConnections.length ? "已连接" : connected ? `部分已连接 ${connected}/${activeConnections.length}` : "未连接") : "未启用",
      detail: activeConnections.length
        ? [
          `连接：${connected}/${activeConnections.length}`,
          failed?.lastError ? `最近错误：${failed.lastError}` : ""
        ].filter(Boolean).join("；")
        : "设置订阅模式 long_connection 后启用",
      enabled: activeConnections.length > 0,
      state: connected ? "connected" : (activeConnections.length ? "connecting" : "idle"),
      lastEventAt: latest(connections.map((item) => item.lastEventAt)),
      lastError: failed?.lastError || "",
      connections
    };
  }

  async function start() {
    const configs = getConfigs();
    const desiredIds = new Set(configs.filter((item) => item.enabled && item.longConnectionEnabled).map((item) => item.id));
    for (const [id, runtime] of clients.entries()) {
      if (!desiredIds.has(id)) stopClient(id, runtime);
    }
    for (const config of configs) {
      if (!config.enabled || !config.longConnectionEnabled) continue;
      await startClient(config);
    }
    return getStatus();
  }

  async function startClient(config) {
    if (!config.appId || !config.appSecret) {
      clients.set(config.id, { config, client: null, started: false, lastEventAt: "", lastError: "缺少 FEISHU_APP_ID 或 FEISHU_APP_SECRET" });
      return;
    }
    const existing = clients.get(config.id);
    if (existing?.started) return;
    const lark = sdk || require("@larksuiteoapi/node-sdk");
    const runtime = existing || { config, client: null, started: false, lastEventAt: "", lastError: "" };
    runtime.config = config;
    clients.set(config.id, runtime);
    if (!lark?.WSClient || !lark?.EventDispatcher) {
      runtime.lastError = "未安装 @larksuiteoapi/node-sdk 或 SDK 缺少 WSClient";
      return;
    }
    const eventDispatcher = new lark.EventDispatcher({}).register({
      "im.message.receive_v1": async (data) => {
        runtime.lastEventAt = new Date().toISOString();
        try {
          await connector.handleLongConnectionEvent(data, { connectionIndex: config.index });
        } catch (error) {
          runtime.lastError = error?.message || String(error);
          await appendAuditEvent?.("connector.feishu.long_connection.error", {
            connectionIndex: config.index,
            connectionName: config.name,
            error: runtime.lastError
          });
        }
      }
    });
    runtime.client = new lark.WSClient({
      appId: config.appId,
      appSecret: config.appSecret,
      loggerLevel: lark.LoggerLevel?.warn ?? 2,
      onReady: async () => {
        runtime.lastError = "";
        logger.log?.(`Feishu long connection ready: ${config.name}`);
        await appendAuditEvent?.("connector.feishu.long_connection.ready", { transport: "long_connection", connectionIndex: config.index, connectionName: config.name });
      },
      onError: async (error) => {
        runtime.lastError = error?.message || String(error || "连接失败");
        logger.warn?.(`Feishu long connection error (${config.name}): ${runtime.lastError}`);
        await appendAuditEvent?.("connector.feishu.long_connection.error", { connectionIndex: config.index, connectionName: config.name, error: runtime.lastError });
      },
      onReconnecting: () => {
        logger.warn?.(`Feishu long connection reconnecting: ${config.name}`);
      },
      onReconnected: () => {
        runtime.lastError = "";
        logger.log?.(`Feishu long connection reconnected: ${config.name}`);
      }
    });
    runtime.started = true;
    try {
      await runtime.client.start({ eventDispatcher });
    } catch (error) {
      runtime.lastError = error?.message || String(error);
      runtime.started = false;
      await appendAuditEvent?.("connector.feishu.long_connection.error", { connectionIndex: config.index, connectionName: config.name, error: runtime.lastError });
    }
  }

  function stop() {
    for (const [id, runtime] of clients.entries()) stopClient(id, runtime);
  }

  function stopClient(id, runtime) {
    runtime?.client?.close?.({ force: true });
    clients.delete(id);
  }

  return { start, stop, getStatus };
}

function normalizeConnectionConfig(raw = {}, index = 0) {
  const mode = String(raw.subscriptionMode || "").trim().toLowerCase();
  const enabledFlag = String(raw.enabled || "").trim().toLowerCase();
  const appId = String(raw.appId || "").trim();
  const appSecret = String(raw.appSecret || "").trim();
  return {
    id: String(raw.id || `feishu-${index}`).trim(),
    index,
    name: String(raw.name || `飞书 ${index + 1}`).trim(),
    enabled: enabledFlag === "1" || enabledFlag === "true" || Boolean(appId && appSecret),
    longConnectionEnabled: mode === "long_connection" || mode === "long-connection" || mode === "ws" || mode === "websocket",
    appId,
    appSecret
  };
}

function latest(values = []) {
  return values.filter(Boolean).sort().at(-1) || "";
}

function mapStateLabel(state) {
  return {
    idle: "未连接",
    starting: "启动中",
    connecting: "连接中",
    connected: "已连接",
    reconnecting: "重连中",
    failed: "连接失败"
  }[state] || state || "未知";
}

module.exports = { createFeishuLongConnectionService, mapStateLabel };
