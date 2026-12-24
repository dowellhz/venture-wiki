const { Result } = require("../../shared/result.js");

function createFeishuMessageReceiver({
  acceptIngest,
  audit,
  buildIngestPayloadFromEvent,
  claimMessage,
  getConfig,
  handleConversationalMessage,
  handlePendingMaterialCompanyPrompt,
  isConnectionTestText,
  normalizeFeishuEvent,
  rememberConversationMessage,
  rememberReceiveTarget,
  verifyToken
} = {}) {
  async function handleWebhook(payload = {}, headers = {}) {
    const config = getConfig();
    const challenge = payload.challenge || payload?.event?.challenge;
    if (challenge) {
      const verification = verifyToken(payload, config);
      if (!verification.ok) return Result.fail(verification.error);
      return { challenge };
    }
    if (!config.enabled) return Result.fail("飞书连接未配置");
    const verification = verifyToken(payload, config);
    if (!verification.ok) return Result.fail(verification.error);

    const event = { ...normalizeFeishuEvent(payload, headers), connectionId: "webhook" };
    rememberConversationMessage(event, "user", event.text);
    return routeIncomingMessage({ event, config, transport: "webhook" });
  }

  async function handleLongConnectionEvent(data = {}, options = {}) {
    const config = getConfig(options);
    if (!config.enabled) return Result.fail("飞书连接未配置");
    const payload = {
      header: { event_type: "im.message.receive_v1" },
      event: data
    };
    const connectionId = config.id || (Number.isFinite(Number(options.connectionIndex)) ? `connection-${options.connectionIndex}` : "default");
    const event = { ...normalizeFeishuEvent(payload), connectionId, connectionIndex: options.connectionIndex };
    rememberReceiveTarget(options.connectionIndex, event);
    rememberConversationMessage(event, "user", event.text);
    return routeIncomingMessage({ event, config, transport: "long_connection" });
  }

  async function routeIncomingMessage({ event, config, transport }) {
    if (!event.messageId) return { ok: true, ignored: true, reason: "非消息事件，已忽略" };
    if (!claimMessage(event.messageId)) return { ok: true, duplicate: true, messageId: event.messageId };
    if (isConnectionTestText(event.text)) {
      await audit.record("connector.feishu.test_received", {
        actor: event.senderName || event.senderId || "飞书",
        messageId: event.messageId,
        transport
      });
      return { ok: true, test: true, message: transport === "long_connection" ? "飞书长连接测试消息已收到" : "飞书测试消息已收到" };
    }
    const conversationResult = await handleConversationalMessage(event, config, transport);
    if (conversationResult) return conversationResult;

    const parsed = await buildIngestPayloadFromEvent(event, config);
    if (parsed.needsCompanySelection || parsed.needsCompanyConfirmation) {
      return handlePendingMaterialCompanyPrompt({ event, config, transport, parsed, reason: parsed.error });
    }
    if (!parsed.ok) {
      await audit.record("connector.feishu.ignored", {
        actor: event.senderName || "飞书",
        messageId: event.messageId,
        reason: parsed.error,
        ...(transport === "long_connection" ? { transport } : {})
      });
      return { ok: true, ignored: true, reason: parsed.error };
    }

    return acceptIngest({ event, parsed, transport });
  }

  return {
    handleLongConnectionEvent,
    handleWebhook,
    routeIncomingMessage
  };
}

module.exports = {
  createFeishuMessageReceiver
};
