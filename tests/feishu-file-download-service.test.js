"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFeishuFileDownloadService
} = require("../connectors/feishu/file-download-service.js");

test("Feishu file download adapter authenticates and returns a transport-neutral file", async () => {
  const calls = [];
  const service = createFeishuFileDownloadService({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (url.includes("tenant_access_token")) {
        return { ok: true, json: async () => ({ tenant_access_token: "token_1" }) };
      }
      return { ok: true, arrayBuffer: async () => Buffer.from("pdf") };
    }
  });
  const result = await service.downloadFeishuFile({
    event: { messageId: "message/1" },
    file: { fileKey: "file/1", filename: "meeting.pdf", mime: "application/pdf" },
    config: {
      appId: "app",
      appSecret: "secret",
      baseUrl: "https://open.feishu.cn",
      canDownloadFiles: true
    }
  });
  assert.equal(result.filename, "meeting.pdf");
  assert.equal(Buffer.from(result.dataBase64, "base64").toString(), "pdf");
  assert.match(calls[1].url, /message%2F1\/resources\/file%2F1/);
  assert.equal(calls[1].options.headers.Authorization, "Bearer token_1");
});

test("Feishu file download adapter fails closed without credentials", async () => {
  let called = false;
  const service = createFeishuFileDownloadService({ fetchImpl: async () => { called = true; } });
  assert.equal(await service.downloadFeishuFile({
    event: { messageId: "message_1" },
    file: { fileKey: "file_1" },
    config: { canDownloadFiles: false }
  }), null);
  assert.equal(called, false);
});
