const assert = require("node:assert/strict");
const test = require("node:test");
const { createFeishuSelectionHandler } = require("../connectors/feishu/selection-handler.js");

test("selection reply resolves company through injected lookup without full state", async () => {
  const calls = [];
  const handler = createFeishuSelectionHandler({
    appendAuditEvent: async () => {},
    findCompanyRecordByName: async (payload) => {
      calls.push(payload);
      return { kind: "entry", item: { id: "entry_1", title: "星辰天合", type: "公司", status: "已发布" } };
    },
    getLastSelectionList: () => ({
      kind: "qa-list",
      items: [{ entryId: "entry_1", companyName: "星辰天合", text: "星辰天合资料。" }]
    }),
    rememberConversationMessage: () => {},
    sendFeishuTextMessage: async () => {
      throw new Error("fallback selection detail should not be sent");
    },
    setLastSelectionList: () => {},
    handleCompanyIntroQuery: async ({ companyName, record }) => ({ ok: true, companyName, record })
  });

  const result = await handler.handleSelectionReply({
    event: { text: "1", messageId: "om_1", senderId: "user_1" },
    config: {},
    transport: "test"
  });

  assert.equal(result.ok, true);
  assert.equal(result.companyName, "星辰天合");
  assert.deepEqual(calls, [{ entryId: "entry_1", companyName: "星辰天合" }]);
});
