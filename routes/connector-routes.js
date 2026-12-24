function createConnectorRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  connectorServices = {},
  appendAuditEvent = async () => {}
} = {}) {
  async function handlePublic(req, res, url) {
    if (req.method === "POST" && url.pathname === "/api/connectors/feishu/webhook") {
      logApi(req.method, url.pathname);
      if (!connectorServices.feishu?.handleWebhook) return json(res, { ok: false, error: "飞书连接未启用" });
      const payload = await readBodyJson(req);
      return json(res, await connectorServices.feishu.handleWebhook(payload, req.headers || {}));
    }
    return false;
  }

  async function handleProtected(req, res, url) {
    if (req.method === "GET" && url.pathname === "/api/connectors/status") {
      logApi(req.method, url.pathname);
      return json(res, { ok: true, connectors: connectorStatusList(connectorServices) });
    }
    if (req.method === "POST" && url.pathname === "/api/feishu-test") {
      logApi(req.method, url.pathname);
      if (!connectorServices.feishu?.testConnection) return json(res, { ok: false, error: "飞书连接未启用" });
      const payload = await readBodyJson(req);
      return json(res, await connectorServices.feishu.testConnection(payload));
    }
    if (req.method === "POST" && url.pathname === "/api/feishu-broadcast") {
      logApi(req.method, url.pathname);
      if (!connectorServices.feishu?.broadcastText) return json(res, { ok: false, error: "飞书连接未启用" });
      const payload = await readBodyJson(req);
      return json(res, await connectorServices.feishu.broadcastText(payload));
    }
    if (req.method === "POST" && url.pathname === "/api/feishu-broadcast-file") {
      logApi(req.method, url.pathname);
      if (!connectorServices.feishu?.broadcastFile) return json(res, { ok: false, error: "飞书连接未启用" });
      const payload = await readBodyJson(req);
      return json(res, await connectorServices.feishu.broadcastFile(payload));
    }
    if (req.method === "POST" && url.pathname === "/api/feishu-switch-context") {
      logApi(req.method, url.pathname);
      if (!connectorServices.feishu?.switchBroadcastContext) return json(res, { ok: false, error: "飞书连接未启用" });
      const payload = await readBodyJson(req);
      return json(res, await connectorServices.feishu.switchBroadcastContext(payload));
    }
    if (req.method === "POST" && url.pathname === "/api/feishu-long-connection/action") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      const service = connectorServices.feishuLongConnection;
      if (!service?.start || !service?.stop) return json(res, { ok: false, error: "飞书长连接服务未启用" });
      const action = String(payload.action || "").trim();
      if (action === "stop") {
        service.stop();
        await appendAuditEvent("connector.feishu.long_connection.stop", { actor: payload.actor || "前端配置页" });
        return json(res, { ok: true, status: service.getStatus?.() });
      }
      if (action === "start") {
        const status = await service.start();
        await appendAuditEvent("connector.feishu.long_connection.start", { actor: payload.actor || "前端配置页", state: status?.state || "" });
        return json(res, { ok: true, status });
      }
      return json(res, { ok: false, error: "未知操作" });
    }
    return false;
  }

  return { handlePublic, handleProtected };
}

function connectorStatusList(connectorServices = {}) {
  return Object.values(connectorServices)
    .filter((service) => service?.getStatus)
    .map((service) => service.getStatus());
}

module.exports = { createConnectorRoutes, connectorStatusList };
