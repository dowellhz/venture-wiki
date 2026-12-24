const { assertTextFragment } = require("./helpers/text-assertions.js");
const test = require("node:test");
const assert = require("node:assert/strict");

const { createFeishuSourceCommandFlowService } = require("../connectors/feishu/source-command-flow-service.js");

test("source command flow does not delete when company or source number is missing", async () => {
  let removeCalled = false;
  const replies = [];
  const service = createFeishuSourceCommandFlowService({
    audit: { record: async () => {} },
    entryWorkflowService: { removeEntrySourceRef: async () => { removeCalled = true; } },
    getActiveConversation: () => null,
    readConnectorState: async () => ({
      entries: [{ id: "e1", type: "公司", status: "已发布", title: "Acme", sourceIds: ["s1"] }],
      sources: [{ id: "s1", title: "Acme source", path: "https://example.com/a" }]
    }),
    readState: async () => ({}),
    sendFeishuTextMessage: async ({ text }) => {
      replies.push(text);
      return { ok: true };
    },
    setActiveConversation: () => {}
  });

  const missingCompany = await service.handleSourceCommand({
    event: { messageId: "m1", text: "/source delete S1" },
    config: {},
    transport: "webhook",
    command: { action: "delete", index: 1 },
    slash: true
  });
  assert.equal(missingCompany.missingCompany, true);

  const missingSource = await createFeishuSourceCommandFlowService({
    audit: { record: async () => {} },
    entryWorkflowService: { removeEntrySourceRef: async () => { removeCalled = true; } },
    getActiveConversation: () => ({ entryId: "e1" }),
    readConnectorState: async () => ({
      entries: [{ id: "e1", type: "公司", status: "已发布", title: "Acme", sourceIds: ["s1"] }],
      sources: [{ id: "s1", title: "Acme source", path: "https://example.com/a" }]
    }),
    readState: async () => ({}),
    sendFeishuTextMessage: async ({ text }) => {
      replies.push(text);
      return { ok: true };
    },
    setActiveConversation: () => {}
  }).handleSourceCommand({
    event: { messageId: "m2", text: "/source delete S9" },
    config: {},
    transport: "webhook",
    command: { action: "delete", index: 9 },
    slash: true
  });

  assert.equal(missingSource.missingSource, true);
  assert.equal(removeCalled, false);
  assert.match(replies.join("\n"), /还没有选定公司/);
  assert.match(replies.join("\n"), /没有找到 S9/);
});

test("source ref command maps multiple public pages to stable source numbers", async () => {
  const replies = [];
  const service = createFeishuSourceCommandFlowService({
    audit: { record: async () => {} },
    getActiveConversation: () => ({ entryId: "e1" }),
    readConnectorState: async () => ({
      entries: [{ id: "e1", type: "公司", status: "已发布", title: "Acme", sourceIds: ["s1"] }],
      sources: [{
        id: "s1",
        title: "Acme package",
        publicPages: [
          { url: "https://example.com/a", title: "Page A", searchSummary: "A summary" },
          { url: "https://example.com/b", title: "Page B", searchSummary: "B summary" }
        ]
      }]
    }),
    readState: async () => ({}),
    sendFeishuTextMessage: async ({ text }) => {
      replies.push(text);
      return { ok: true };
    },
    setActiveConversation: () => {}
  });

  const result = await service.handleRefSlashCommand({
    event: { messageId: "m1", text: "/ref S2" },
    config: {},
    transport: "webhook",
    command: { index: 2 }
  });

  assert.equal(result.sourceNo, "S2");
  assert.match(replies[0], /Page B/);
  assertTextFragment(replies[0], "https://example.com/b");
});
