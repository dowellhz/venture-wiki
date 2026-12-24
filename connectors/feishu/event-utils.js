function normalizeFeishuEvent(payload = {}) {
  const event = payload.event || {};
  const header = payload.header || {};
  const message = event.message || payload.message || {};
  const sender = event.sender || payload.sender || {};
  const content = parseJson(message.content) || {};
  const text = extractFeishuText(content, message.message_type || message.msg_type || "");
  const senderOpenId = sender.sender_id?.open_id || sender.open_id || "";
  const senderUserId = sender.sender_id?.user_id || sender.user_id || "";
  return {
    eventType: header.event_type || payload.event_type || "",
    messageId: message.message_id || message.open_message_id || payload.message_id || "",
    messageType: message.message_type || message.msg_type || "",
    chatId: message.chat_id || message.chatId || "",
    senderId: senderOpenId || senderUserId,
    senderOpenId,
    senderUserId,
    senderName: sender.sender_name || sender.name || "",
    text,
    files: extractFeishuFiles(content, message)
  };
}

function extractFeishuText(content, messageType) {
  if (typeof content === "string") return content;
  if (messageType === "text" || content.text) return String(content.text || "");
  if (messageType === "post" || content.content) {
    const groups = Array.isArray(content.content) ? content.content : [];
    return groups.flat().map((item) => {
      if (item.tag === "a") return [item.text, item.href].filter(Boolean).join(" ");
      return item.text || item.name || item.href || "";
    }).filter(Boolean).join("\n");
  }
  return "";
}

function extractFeishuFiles(content, message) {
  const fileKey = content.file_key || content.fileKey || content.image_key || "";
  if (!fileKey) return [];
  return [{
    fileKey,
    filename: content.file_name || content.filename || message.file_name || `feishu-file-${fileKey}`,
    size: Number(content.file_size || content.size || message.file_size || 0),
    mime: content.mime_type || content.mime || ""
  }];
}

function parseJson(value) {
  if (!value) return {};
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return { text: String(value || "") };
  }
}

module.exports = {
  normalizeFeishuEvent,
  extractFeishuText,
  extractFeishuFiles,
  parseJson
};
