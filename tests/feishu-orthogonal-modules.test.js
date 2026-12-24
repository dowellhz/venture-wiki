const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { createFeishuConversationStore } = require("../connectors/feishu/conversation-store.js");
const { createFeishuIntentRouter } = require("../connectors/feishu/intent-router.js");
const { createFeishuMessageReceiver } = require("../connectors/feishu/message-receiver.js");
const { createFeishuMessageSender } = require("../connectors/feishu/message-sender.js");
const {
  createFeishuSlashCommandFlowService
} = require("../connectors/feishu/slash-command-flow-service.js");

const repoRoot = path.join(__dirname, "..");

test("message receiver handles webhook challenge without routing dependencies", async () => {
  const receiver = createFeishuMessageReceiver({
    acceptIngest: async () => assert.fail("acceptIngest should not run"),
    audit: { record: async () => {} },
    buildIngestPayloadFromEvent: async () => assert.fail("buildIngestPayloadFromEvent should not run"),
    claimMessage: () => true,
    getConfig: () => ({ enabled: true, verificationToken: "token" }),
    handleConversationalMessage: async () => null,
    handlePendingMaterialCompanyPrompt: async () => null,
    isConnectionTestText: () => false,
    normalizeFeishuEvent: () => ({}),
    rememberConversationMessage: () => {},
    rememberReceiveTarget: () => {},
    verifyToken: () => ({ ok: true })
  });

  assert.deepEqual(await receiver.handleWebhook({ challenge: "abc" }), { challenge: "abc" });
});

test("message receiver routes normal webhook messages to ingest when conversation router does not handle them", async () => {
  const calls = [];
  const receiver = createFeishuMessageReceiver({
    acceptIngest: async ({ event, parsed, transport }) => ({ ok: true, event, parsed, transport }),
    audit: { record: async (type) => calls.push(type) },
    buildIngestPayloadFromEvent: async () => ({ ok: true, payload: { companyName: "Acme" } }),
    claimMessage: () => true,
    getConfig: () => ({ enabled: true }),
    handleConversationalMessage: async () => null,
    handlePendingMaterialCompanyPrompt: async () => assert.fail("prompt should not run"),
    isConnectionTestText: () => false,
    normalizeFeishuEvent: () => ({ messageId: "m1", text: "Acme material", senderName: "User" }),
    rememberConversationMessage: () => calls.push("remember"),
    rememberReceiveTarget: () => {},
    verifyToken: () => ({ ok: true })
  });

  const result = await receiver.handleWebhook({});

  assert.equal(result.ok, true);
  assert.equal(result.transport, "webhook");
  assert.equal(result.parsed.payload.companyName, "Acme");
  assert.deepEqual(calls, ["remember"]);
});

test("message receiver does not downgrade a long multiline prep command to text material ingest", async () => {
  const prompt = `EverMind 公司研究\n${"团队、产品、技术和商业模式背景。".repeat(100)}`;
  let receivedPrompt = "";
  const slashCommands = createFeishuSlashCommandFlowService({
    audit: { record: async () => {} },
    handleCompanyIntroQuery: async () => null,
    handleMeetingSumSlashCommand: async () => null,
    handleRefSlashCommand: async () => null,
    handleReportSlashCommand: async () => null,
    handleResearchSlashCommand: async ({ command }) => {
      receivedPrompt = command.prompt;
      return { ok: true, command: true, research: true };
    },
    handleSourceCommand: async () => null,
    sendFeishuTextMessage: async () => ({ ok: true })
  });
  const receiver = createFeishuMessageReceiver({
    acceptIngest: async () => assert.fail("acceptIngest should not run"),
    audit: { record: async () => {} },
    buildIngestPayloadFromEvent: async () => assert.fail("text material parsing should not run"),
    claimMessage: () => true,
    handleConversationalMessage: (event, config, transport) => (
      slashCommands.handleGlobalSlashCommand({ event, config, transport })
    ),
    isConnectionTestText: () => false
  });

  const result = await receiver.routeIncomingMessage({
    event: { messageId: "prep-long", text: `/prep ${prompt}` },
    config: {},
    transport: "long_connection"
  });

  assert.equal(result.research, true);
  assert.equal(receivedPrompt, prompt);
});

test("intent router can be tested independently from receiver and sender", async () => {
  const calls = [];
  const router = createFeishuIntentRouter({
    getPendingCreation: () => true,
    getPendingReportCreation: () => false,
    handleActiveGraph: async () => calls.push("graph"),
    handleCompanyCreationConfirmation: async () => ({ ok: true, created: true }),
    handleGlobalSlashCommand: async () => null,
    handlePendingMaterialCompanySelection: async () => calls.push("material"),
    handlePendingReportCreationReply: async () => calls.push("report"),
    handleSourceCommand: async () => calls.push("source"),
    selectionHandler: { handleSelectionReply: async () => calls.push("selection") }
  });

  const result = await router.handleConversationalMessage({ text: "confirm" }, {}, "webhook");

  assert.deepEqual(result, { ok: true, created: true });
  assert.deepEqual(calls, []);
});

test("message sender switches broadcast context without receiver mocks", async () => {
  const active = [];
  const audits = [];
  let fullStateReads = 0;
  const sender = createFeishuMessageSender({
    appendAuditEvent: async () => {},
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    fetchImpl: async () => ({}),
    findCompanyEntry: () => ({ id: "e1", title: "Acme" }),
    findCompanyRecordByName: async ({ companyName }) => ({
      kind: "entry",
      item: { id: "e1", title: companyName, type: "公司", status: "已发布" }
    }),
    getBroadcastConnections: () => [{ index: 0 }],
    getConfig: () => ({ enabled: true, id: "c1", name: "main" }),
    getLastReceiveTarget: () => ({ receiveId: "chat1", receiveIdType: "chat_id" }),
    getStatus: () => ({}),
    readConnectorState: async () => {
      fullStateReads += 1;
      return { entries: [{ id: "e1", title: "Acme" }] };
    },
    readState: async () => {
      fullStateReads += 1;
      return {};
    },
    setActiveConversation: (event, entry) => active.push({ event, entry })
  });

  const result = await sender.switchBroadcastContext({ companyName: "Acme" });

  assert.equal(result.ok, true);
  assert.equal(result.switched, 1);
  assert.equal(active[0].entry.title, "Acme");
  assert.equal(audits[0].type, "connector.feishu.broadcast_context.switch");
  assert.equal(fullStateReads, 0);
});

test("conversation store persists through injected storage interface", () => {
  const storage = createMemoryJsonStorage();
  const event = { chatId: "chat1", senderOpenId: "user1", connectionId: "conn1", messageId: "m1" };
  const first = createFeishuConversationStore({ storage });
  first.setPendingMaterialIngest(event, { companyName: "Acme" });
  first.setPendingMeetingPrep(event, { prompt: "研究 Acme", stage: "await_material" });

  const second = createFeishuConversationStore({ storage });
  assert.equal(second.getPendingMaterialIngest(event).companyName, "Acme");
  assert.equal(second.getPendingMeetingPrep(event).prompt, "研究 Acme");
});

test("feishu connector responsibilities are split into orthogonal modules", () => {
  const connector = read("connectors/feishu-connector.js");
  const connectorServices = read("connectors/feishu/connector-services.js");
  const conversationStore = read("connectors/feishu/conversation-store.js");

  assert.ok(connector.split(/\r?\n/).length <= 300, "feishu-connector.js should stay at entry-layer size");
  assert.ok(connectorServices.split(/\r?\n/).length <= 300, "connector-services.js should stay below the single-file limit");
  assert.match(connectorServices, /createFeishuMessageReceiver/);
  assert.match(connectorServices, /createFeishuIntentRouter/);
  assert.match(connectorServices, /createFeishuMessageSender/);
  assert.doesNotMatch(connector, /broadcastFeishuText/);
  assert.doesNotMatch(connector, /testFeishuConnection/);
  assert.doesNotMatch(conversationStore, /fs\./);
  assert.doesNotMatch(conversationStore, /writeFileSync|readFileSync|existsSync|mkdirSync|unlinkSync/);
});

function createMemoryJsonStorage() {
  const records = new Map();
  return {
    deleteJson(relativePath) {
      records.delete(relativePath);
    },
    readJson(relativePath, fallback = null) {
      return records.has(relativePath) ? records.get(relativePath) : fallback;
    },
    writeJson(relativePath, payload) {
      records.set(relativePath, JSON.parse(JSON.stringify(payload)));
    }
  };
}

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), "utf8");
}
