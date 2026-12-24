"use strict";

const { getTenantAccessToken } = require("./sender.js");

function createFeishuFileDownloadService({ fetchImpl = globalThis.fetch } = {}) {
  async function downloadFeishuFile({ event = {}, file = {}, config = {} } = {}) {
    if (!config.canDownloadFiles || !fetchImpl || !event.messageId || !file.fileKey) return null;
    const token = await getTenantAccessToken({ config, fetchImpl });
    if (!token) return null;
    const url = `${config.baseUrl}/open-apis/im/v1/messages/${encodeURIComponent(event.messageId)}/resources/${encodeURIComponent(file.fileKey)}?type=file`;
    const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) return null;
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    return {
      filename: file.filename || `feishu-file-${file.fileKey}`,
      fileKey: file.fileKey,
      mime: file.mime || "application/octet-stream",
      size: file.size || buffer.length,
      dataBase64: buffer.toString("base64")
    };
  }

  return Object.freeze({ downloadFeishuFile });
}

module.exports = { createFeishuFileDownloadService };
