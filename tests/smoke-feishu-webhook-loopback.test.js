"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("Feishu loopback smoke posts the connection-test event without exposing its token", async () => {
  const { runFeishuWebhookLoopbackSmoke } = await import(
    "../scripts/smoke-feishu-webhook-loopback.mjs"
  );
  let request = null;
  const result = await runFeishuWebhookLoopbackSmoke({
    verificationToken: "private-token",
    now: () => 123,
    fetchImpl: async (url, options) => {
      request = { url: String(url), options };
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true, test: true })
      };
    }
  });

  const body = JSON.parse(request.options.body);
  assert.equal(request.url, "http://127.0.0.1:1234/api/connectors/feishu/webhook");
  assert.equal(JSON.parse(body.event.message.content).text, "调通测试");
  assert.equal(result.ok, true);
  assert.doesNotMatch(JSON.stringify(result), /private-token/);
});

test("Feishu loopback smoke refuses external targets", async () => {
  const { runFeishuWebhookLoopbackSmoke } = await import(
    "../scripts/smoke-feishu-webhook-loopback.mjs"
  );

  await assert.rejects(
    () => runFeishuWebhookLoopbackSmoke({
      baseUrl: "https://wiki.example.com",
      verificationToken: "private-token",
      fetchImpl: async () => {
        throw new Error("must not send");
      }
    }),
    /only accepts a local HTTP target/
  );
});

test("Feishu loopback smoke requires the configured token and test response", async () => {
  const { runFeishuWebhookLoopbackSmoke } = await import(
    "../scripts/smoke-feishu-webhook-loopback.mjs"
  );

  await assert.rejects(
    () => runFeishuWebhookLoopbackSmoke({ verificationToken: "" }),
    /verification token is required/
  );
  await assert.rejects(
    () => runFeishuWebhookLoopbackSmoke({
      verificationToken: "private-token",
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true })
      })
    }),
    /loopback smoke failed/
  );
});
