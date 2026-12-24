const assert = require("node:assert/strict");
const test = require("node:test");
const { sanitizeHttpErrorMessage } = require("../shared/http-error-message.js");

test("HTTP error sanitizer converts a Cloudflare 524 page into a concise message", () => {
  const html = `<!DOCTYPE html><html><head><title>wiki.example | 524: A timeout occurred</title></head>
    <body><h1><span>A timeout occurred</span> <span>Error code 524</span></h1>${"x".repeat(5000)}</body></html>`;
  const message = sanitizeHttpErrorMessage(html, { status: 524 });

  assert.equal(message, "请求超时（HTTP 524）：服务器处理时间过长，请稍后重试。");
  assert.doesNotMatch(message, /<!DOCTYPE|<html|cloudflare/i);
  assert.ok(message.length < 80);
});

test("HTTP error sanitizer reads JSON error payloads and bounds plain text", () => {
  assert.equal(sanitizeHttpErrorMessage('{"ok":false,"error":"配置无效"}', { status: 400 }), "配置无效");
  assert.equal(sanitizeHttpErrorMessage("x".repeat(500), { status: 400, maxLength: 40 }), `${"x".repeat(39)}…`);
});
