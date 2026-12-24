const assert = require("node:assert/strict");
const test = require("node:test");
const { createFeishuIntentRouterService } = require("../connectors/feishu/feishu-intent-router-service.js");

test("Feishu intent router reads company hints without full state fallback", async () => {
  const audits = [];
  let requestBody = null;
  const service = createFeishuIntentRouterService({
    intentModelConfig: () => ({ apiKey: "test-key", baseUrl: "https://example.test", model: "test-model" }),
    readCompanyHints: async () => [{ title: "星辰天合", aliases: ["XSKY"] }],
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    fetchImpl: async (_url, options = {}) => {
      requestBody = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({ intent: "company_lookup", confidence: 0.9, companyName: "星辰天合" }) } }]
        })
      };
    },
    now: () => "2026-01-01T00:00:00.000Z"
  });

  const result = await service.classifyMessage({ event: { text: "星辰天合", messageId: "om_1" } });

  assert.equal(result.ok, true);
  assert.match(requestBody.messages[1].content, /星辰天合/);
  assert.match(requestBody.messages[1].content, /XSKY/);
  assert.equal(audits.some((item) => item.type === "state.full_state_read_fallback"), false);
});
