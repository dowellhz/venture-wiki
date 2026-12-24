const { Result } = require("../../shared/result.js");
const {
  broadcastFeishuFile,
  broadcastFeishuText,
  testFeishuConnection
} = require("./sender.js");

function createFeishuMessageSender({
  appendAuditEvent,
  audit,
  fetchImpl,
  findCompanyEntry,
  findCompanyRecordByName,
  getBroadcastConnections,
  getConfig,
  getLastReceiveTarget,
  getStatus,
  readConnectorState,
  setActiveConversation
} = {}) {
  async function testConnection(options = {}) {
    const config = getConfig(options);
    return testFeishuConnection({
      options,
      config,
      status: getStatus(),
      fetchImpl,
      getLastReceiveTarget,
      appendAuditEvent
    });
  }

  async function broadcastText(options = {}) {
    return broadcastFeishuText({
      text: options.text,
      actor: options.actor || "系统",
      uuid: options.uuid,
      connections: getBroadcastConnections(),
      getConfig,
      getLastReceiveTarget,
      fetchImpl,
      appendAuditEvent
    });
  }

  async function broadcastFile(options = {}) {
    return broadcastFeishuFile({
      filename: options.filename,
      mime: options.mime || "application/pdf",
      dataBase64: options.dataBase64,
      actor: options.actor || "系统",
      connections: getBroadcastConnections(),
      getConfig,
      getLastReceiveTarget,
      fetchImpl,
      appendAuditEvent
    });
  }

  async function switchBroadcastContext(options = {}) {
    const entry = await resolveBroadcastEntry(options);
    if (!entry) return Result.fail("没有找到公司条目", { total: 0, switched: 0, results: [] });
    const results = [];
    for (const connection of getBroadcastConnections()) {
      const config = getConfig({ connectionIndex: connection.index });
      if (!config.enabled) {
        results.push({ index: connection.index, name: config.name, ok: false, skipped: true, error: "飞书未启用" });
        continue;
      }
      const fallbackTarget = getLastReceiveTarget(connection.index);
      const receiveId = config.testReceiveId || fallbackTarget.receiveId || "";
      const receiveIdType = config.testReceiveId ? (config.testReceiveIdType || "open_id") : (fallbackTarget.receiveIdType || "open_id");
      if (!receiveId) {
        results.push({ index: connection.index, name: config.name, ok: false, skipped: true, error: "缺少接收 ID" });
        continue;
      }
      const event = {
        connectionId: config.id || (Number.isFinite(Number(connection.index)) ? `connection-${connection.index}` : "default"),
        connectionIndex: connection.index,
        chatId: receiveIdType === "chat_id" ? receiveId : "",
        senderId: receiveIdType === "open_id" ? receiveId : "",
        senderOpenId: receiveIdType === "open_id" ? receiveId : "",
        senderUserId: receiveIdType === "user_id" ? receiveId : ""
      };
      setActiveConversation(event, entry);
      results.push({ index: connection.index, name: config.name, ok: true, entryId: entry.id, companyName: entry.title });
    }
    const summary = {
      ok: results.some((item) => item.ok),
      total: results.length,
      switched: results.filter((item) => item.ok).length,
      skipped: results.filter((item) => item.skipped).length,
      results
    };
    await audit.record("connector.feishu.broadcast_context.switch", {
      actor: options.actor || "系统",
      entryId: entry.id,
      companyName: entry.title,
      total: summary.total,
      switched: summary.switched,
      skipped: summary.skipped
    });
    return summary;
  }

  async function resolveBroadcastEntry(options = {}) {
    if (typeof findCompanyRecordByName === "function") {
      const record = await findCompanyRecordByName({
        entryId: options.entryId || "",
        companyName: options.companyName || ""
      });
      return record?.item || null;
    }
    if (typeof readConnectorState !== "function") return null;
    const state = await readConnectorState("feishu.broadcast.switch_context", {
      entryId: options.entryId || "",
      companyName: options.companyName || ""
    });
    return (state.entries || []).find((item) => item.id === options.entryId)
      || findCompanyEntry(state, options.companyName);
  }

  return {
    getDeliveryReadiness: () => getBroadcastConnections().map((connection) => {
      const config = getConfig({ connectionIndex: connection.index });
      const target = getLastReceiveTarget(connection.index) || {};
      const credentialsReady = Boolean(config.appId && config.appSecret);
      const recipientReady = Boolean(config.testReceiveId || target.receiveId);
      return {
        index: connection.index, name: config.name || connection.name,
        enabled: Boolean(config.enabled), credentialsReady, recipientReady,
        deliveryReady: Boolean(config.enabled && credentialsReady && recipientReady),
        recipientSource: config.testReceiveId ? "configured" : target.receiveId ? "conversation" : "missing",
        lastDelivery: "see_audit"
      };
    }),
    broadcastFile,
    broadcastText,
    switchBroadcastContext,
    testConnection
  };
}

module.exports = {
  createFeishuMessageSender
};
