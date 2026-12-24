const { Result } = require("../../shared/result.js");
async function getTenantAccessToken({ config, fetchImpl }) {
  const response = await fetchImpl(`${config.baseUrl}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ app_id: config.appId, app_secret: config.appSecret })
  });
  if (!response.ok) return "";
  const payload = await response.json();
  return payload.tenant_access_token || "";
}

async function sendFeishuTextMessage({
  event = {},
  config,
  text,
  receiveId: explicitReceiveId,
  receiveIdType: explicitReceiveIdType,
  uuid,
  fetchImpl
}) {
  if (!fetchImpl || !config.canDownloadFiles) return Result.fail("缺少飞书 App 凭证");
  const receiveId = explicitReceiveId || event.chatId || event.senderId;
  const receiveIdType = explicitReceiveIdType || (event.chatId ? "chat_id" : "open_id");
  if (!receiveId) return Result.fail("消息缺少 chat_id/open_id，无法回复");
  return sendFeishuTextMessageToReceiveId({ config, receiveId, receiveIdType, text, uuid, fetchImpl });
}

async function sendFeishuTextMessageToReceiveId({
  config,
  receiveId,
  receiveIdType = "chat_id",
  text,
  uuid,
  fetchImpl
}) {
  if (!fetchImpl || !config.canDownloadFiles) return Result.fail("缺少飞书 App 凭证");
  if (!receiveId) return Result.fail("缺少测试接收 ID");
  const token = await getTenantAccessToken({ config, fetchImpl });
  if (!token) return Result.fail("获取 tenant_access_token 失败");
  const response = await fetchImpl(`${config.baseUrl}/open-apis/im/v1/messages?receive_id_type=${receiveIdType}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=utf-8"
    },
    body: JSON.stringify({
      receive_id: receiveId,
      msg_type: "text",
      content: JSON.stringify({ text: String(text || "").slice(0, 5800) }),
      ...normalizeMessageUuid(uuid)
    })
  });
  if (!response.ok) return Result.fail(`飞书消息发送失败 HTTP ${response.status}`);
  const payload = await response.json().catch(() => ({}));
  if (payload.code && payload.code !== 0) return Result.fail(payload.msg || `飞书消息发送失败 code=${payload.code}`);
  return { ok: true, messageId: readMessageId(payload) };
}

async function sendFeishuFileMessage({
  event = {},
  config,
  filename,
  mime,
  buffer,
  dataBase64,
  receiveId: explicitReceiveId,
  receiveIdType: explicitReceiveIdType,
  uuid,
  fetchImpl
}) {
  if (!fetchImpl || !config.canDownloadFiles) return Result.fail("缺少飞书 App 凭证");
  const receiveId = explicitReceiveId || event.chatId || event.senderId;
  const receiveIdType = explicitReceiveIdType || (event.chatId ? "chat_id" : "open_id");
  if (!receiveId) return Result.fail("消息缺少 chat_id/open_id，无法发送附件");
  return sendFeishuFileMessageToReceiveId({
    config,
    receiveId,
    receiveIdType,
    filename,
    mime,
    buffer,
    dataBase64,
    uuid,
    fetchImpl
  });
}

async function sendFeishuFileMessageToReceiveId({
  config,
  receiveId,
  receiveIdType = "chat_id",
  filename,
  mime = "application/pdf",
  buffer,
  dataBase64,
  uuid,
  fetchImpl
}) {
  if (!fetchImpl || !config.canDownloadFiles) return Result.fail("缺少飞书 App 凭证");
  if (!receiveId) return Result.fail("缺少接收 ID");
  const token = await getTenantAccessToken({ config, fetchImpl });
  if (!token) return Result.fail("获取 tenant_access_token 失败");
  const fileBuffer = buffer || Buffer.from(String(dataBase64 || ""), "base64");
  if (!fileBuffer.length) return Result.fail("缺少附件内容");
  const fileKey = await uploadFeishuFile({ config, token, filename, mime, buffer: fileBuffer, fetchImpl });
  if (!fileKey) return Result.fail("飞书附件上传失败：未返回 file_key");
  const response = await fetchImpl(`${config.baseUrl}/open-apis/im/v1/messages?receive_id_type=${receiveIdType}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=utf-8"
    },
    body: JSON.stringify({
      receive_id: receiveId,
      msg_type: "file",
      content: JSON.stringify({ file_key: fileKey }),
      ...normalizeMessageUuid(uuid)
    })
  });
  if (!response.ok) return Result.fail(`飞书附件消息发送失败 HTTP ${response.status}`);
  const payload = await response.json().catch(() => ({}));
  if (payload.code && payload.code !== 0) return Result.fail(payload.msg || `飞书附件消息发送失败 code=${payload.code}`);
  return { ok: true, fileKey, messageId: readMessageId(payload) };
}

async function uploadFeishuFile({ config, token, filename, mime, buffer, fetchImpl }) {
  if (typeof FormData !== "function" || typeof Blob !== "function") {
    throw new Error("当前 Node 运行时不支持 FormData/Blob，无法上传飞书附件");
  }
  const form = new FormData();
  form.append("file_type", "stream");
  form.append("file_name", String(filename || "企业详情.pdf"));
  form.append("file", new Blob([buffer], { type: mime || "application/octet-stream" }), String(filename || "企业详情.pdf"));
  const response = await fetchImpl(`${config.baseUrl}/open-apis/im/v1/files`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
  if (!response.ok) throw new Error(`飞书附件上传失败 HTTP ${response.status}`);
  const payload = await response.json().catch(() => ({}));
  if (payload.code && payload.code !== 0) throw new Error(payload.msg || `飞书附件上传失败 code=${payload.code}`);
  return payload?.data?.file_key || payload.file_key || "";
}

async function testFeishuConnection({
  options = {},
  config,
  status,
  fetchImpl,
  getLastReceiveTarget,
  appendAuditEvent
}) {
  const connectionIndex = Number.isFinite(Number(options.connectionIndex)) ? Number(options.connectionIndex) : null;
  if (!config.enabled) {
    await appendAuditEvent?.("connector.feishu.test.failure", { actor: "系统", connectionIndex, reason: "飞书未启用" });
    return Result.fail("飞书未启用", { status });
  }
  if (!config.appId || !config.appSecret) {
    await appendAuditEvent?.("connector.feishu.test.failure", { actor: "系统", connectionIndex, reason: "缺少 FEISHU_APP_ID 或 FEISHU_APP_SECRET" });
    return Result.fail("缺少 FEISHU_APP_ID 或 FEISHU_APP_SECRET", { status });
  }
  const startedAt = Date.now();
  try {
    const token = await getTenantAccessToken({ config, fetchImpl });
    const latencyMs = Date.now() - startedAt;
    if (!token) throw new Error("获取 tenant_access_token 失败");
    let sent = null;
    const fallbackTarget = getLastReceiveTarget(connectionIndex);
    const receiveId = config.testReceiveId || fallbackTarget.receiveId || "";
    const receiveIdType = config.testReceiveId ? (config.testReceiveIdType || "open_id") : (fallbackTarget.receiveIdType || "open_id");
    if (receiveId) {
      sent = await sendFeishuTextMessageToReceiveId({
        config,
        receiveId,
        receiveIdType,
        text: options.message || "连接测试！",
        fetchImpl
      });
      if (!sent.ok) throw new Error(sent.error || "测试消息发送失败");
    }
    await appendAuditEvent?.("connector.feishu.test.success", { actor: "系统", connectionIndex, connectionName: config.name, latencyMs, sent: Boolean(sent?.ok) });
    return { ok: true, latencyMs, sent: Boolean(sent?.ok), connectionIndex, connectionName: config.name, status };
  } catch (error) {
    await appendAuditEvent?.("connector.feishu.test.failure", { actor: "系统", connectionIndex, connectionName: config.name, reason: error.message });
    return Result.fail(error.message, { connectionIndex, connectionName: config.name, status });
  }
}

async function broadcastFeishuText({
  text,
  actor = "系统",
  uuid,
  connections,
  getConfig,
  getLastReceiveTarget,
  fetchImpl,
  appendAuditEvent
}) {
  const content = String(text || "").trim();
  if (!content) return Result.fail("缺少发送内容", { total: 0, sent: 0, failed: 0, results: [] });

  const results = [];
  for (const connection of connections) {
    const config = getConfig({ connectionIndex: connection.index });
    if (!config.enabled) {
      results.push({ index: connection.index, name: config.name, ok: false, skipped: true, error: "飞书未启用" });
      continue;
    }
    const fallbackTarget = getLastReceiveTarget(connection.index);
    const receiveId = config.testReceiveId || fallbackTarget.receiveId || "";
    const receiveIdType = config.testReceiveId ? (config.testReceiveIdType || "open_id") : (fallbackTarget.receiveIdType || "open_id");
    const targetSource = config.testReceiveId ? "configured" : "remembered";
    if (!receiveId) {
      results.push({ index: connection.index, name: config.name, ok: false, skipped: true, error: "缺少接收 ID，请先给机器人发送一条单聊消息或配置测试接收 ID" });
      continue;
    }
    try {
      const result = await sendFeishuTextMessageToReceiveId({
        config,
        receiveId,
        receiveIdType,
        text: content,
        uuid,
        fetchImpl
      });
      results.push({ index: connection.index, name: config.name, ok: Boolean(result.ok), error: result.error || "", receiveIdType, receiveId, targetSource });
    } catch (error) {
      results.push({ index: connection.index, name: config.name, ok: false, error: error.message || String(error), receiveIdType, receiveId, targetSource });
    }
  }

  const summary = {
    ok: results.some((item) => item.ok),
    total: results.length,
    sent: results.filter((item) => item.ok).length,
    failed: results.filter((item) => !item.ok && !item.skipped).length,
    skipped: results.filter((item) => item.skipped).length,
    results
  };
  await appendAuditEvent("connector.feishu.broadcast", {
    actor,
    total: summary.total,
    sent: summary.sent,
    failed: summary.failed,
    skipped: summary.skipped,
    targets: summarizeSuccessfulTargets(results),
    errors: results.filter((item) => !item.ok).map((item) => ({ name: item.name, error: item.error })).slice(0, 5)
  });
  return summary;
}

async function broadcastFeishuFile({
  filename,
  mime = "application/pdf",
  dataBase64,
  actor = "系统",
  connections,
  getConfig,
  getLastReceiveTarget,
  fetchImpl,
  appendAuditEvent
}) {
  const content = String(dataBase64 || "").trim();
  if (!content) return Result.fail("缺少附件内容", { total: 0, sent: 0, failed: 0, results: [] });

  const results = [];
  for (const connection of connections) {
    const config = getConfig({ connectionIndex: connection.index });
    if (!config.enabled) {
      results.push({ index: connection.index, name: config.name, ok: false, skipped: true, error: "飞书未启用" });
      continue;
    }
    const fallbackTarget = getLastReceiveTarget(connection.index);
    const receiveId = config.testReceiveId || fallbackTarget.receiveId || "";
    const receiveIdType = config.testReceiveId ? (config.testReceiveIdType || "open_id") : (fallbackTarget.receiveIdType || "open_id");
    const targetSource = config.testReceiveId ? "configured" : "remembered";
    if (!receiveId) {
      results.push({ index: connection.index, name: config.name, ok: false, skipped: true, error: "缺少接收 ID，请先给机器人发送一条单聊消息或配置测试接收 ID" });
      continue;
    }
    try {
      const result = await sendFeishuFileMessageToReceiveId({
        config,
        receiveId,
        receiveIdType,
        filename,
        mime,
        dataBase64: content,
        fetchImpl
      });
      results.push({ index: connection.index, name: config.name, ok: Boolean(result.ok), error: result.error || "", fileKey: result.fileKey || "", receiveIdType, receiveId, targetSource });
    } catch (error) {
      results.push({ index: connection.index, name: config.name, ok: false, error: error.message || String(error), receiveIdType, receiveId, targetSource });
    }
  }

  const summary = {
    ok: results.some((item) => item.ok),
    total: results.length,
    sent: results.filter((item) => item.ok).length,
    failed: results.filter((item) => !item.ok && !item.skipped).length,
    skipped: results.filter((item) => item.skipped).length,
    results
  };
  await appendAuditEvent("connector.feishu.broadcast_file", {
    actor,
    filename,
    total: summary.total,
    sent: summary.sent,
    failed: summary.failed,
    skipped: summary.skipped,
    targets: summarizeSuccessfulTargets(results),
    errors: results.filter((item) => !item.ok).map((item) => ({ name: item.name, error: item.error })).slice(0, 5)
  });
  return summary;
}

function summarizeSuccessfulTargets(results = []) {
  return results
    .filter((item) => item.ok)
    .map((item) => ({
      index: item.index,
      name: item.name,
      receiveIdType: item.receiveIdType || "",
      receiveId: maskReceiveId(item.receiveId),
      targetSource: item.targetSource || "",
      fileKey: item.fileKey ? maskReceiveId(item.fileKey) : ""
    }));
}

function maskReceiveId(value) {
  const text = String(value || "");
  if (!text) return "";
  if (text.length <= 10) return `${text.slice(0, 2)}***${text.slice(-2)}`;
  return `${text.slice(0, 6)}***${text.slice(-4)}`;
}

function normalizeMessageUuid(value) {
  const uuid = String(value || "").trim().slice(0, 50);
  return uuid ? { uuid } : {};
}

function readMessageId(payload = {}) {
  return String(
    payload?.data?.message_id
    || payload?.data?.messageId
    || payload?.message_id
    || payload?.messageId
    || ""
  ).trim();
}

module.exports = {
  broadcastFeishuFile,
  broadcastFeishuText,
  getTenantAccessToken,
  sendFeishuFileMessage,
  sendFeishuFileMessageToReceiveId,
  sendFeishuTextMessage,
  sendFeishuTextMessageToReceiveId,
  testFeishuConnection
};
