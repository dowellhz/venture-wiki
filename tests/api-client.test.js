const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/api-client.js");

test("API client does not expose an upstream HTML error page", async () => {
  const client = create("https://wiki.example.com", {
    fetch: async () => ({
      ok: false,
      status: 524,
      text: async () => "<!DOCTYPE html><html><head><title>524: A timeout occurred</title></head><body>Cloudflare</body></html>"
    })
  });

  await assert.rejects(
    client.postJson("/api/us-company/radar/action", { action: "scan" }),
    (error) => error.message === "请求超时（HTTP 524）：服务器处理时间过长，请稍后重试。"
  );
});

test("API client passes a safe 401 detail to the unauthorized handler", async () => {
  const unauthorized = [];
  const client = create("", {
    fetch: async () => ({ ok: false, status: 401, text: async () => '{"error":"登录已过期"}' }),
    onUnauthorized: (detail) => unauthorized.push(detail)
  });

  await assert.rejects(client.requestJson("/api/state"), /登录已过期/);
  assert.deepEqual(unauthorized, [{ route: "/api/state", status: 401, detail: "登录已过期" }]);
});
