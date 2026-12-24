const test = require("node:test");
const assert = require("node:assert/strict");

const { createFeishuEntryDeliveryService } = require("../connectors/feishu/entry-delivery-service.js");
const { createFeishuMaterialIngestService } = require("../connectors/feishu/material-ingest-service.js");
const { createFeishuPendingMaterialFlowService } = require("../connectors/feishu/pending-material-flow-service.js");
const { createFeishuQaFlowService } = require("../connectors/feishu/qa-flow-service.js");
const { createFeishuSourceCommandFlowService } = require("../connectors/feishu/source-command-flow-service.js");

test("material ingest service builds payload from Feishu text and fetched URL", async () => {
  const audits = [];
  const service = createFeishuMaterialIngestService({
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    crawlerService: {
      fetchPublicPage: async (url) => ({
        url,
        title: "Acme funding",
        text: "Acme announced a new financing round with enough text for extraction.",
        rawMarkdown: "Acme announced a new financing round with enough text for extraction."
      })
    },
    fetchImpl: async () => ({}),
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    notifyIngestCompletion: async () => ({ ok: true }),
    readConnectorState: async () => ({}),
    startBackgroundJob: () => ({ jobId: "job_1" }),
    getConfig: () => ({})
  });

  const result = await service.buildIngestPayloadFromEvent({
    messageId: "m1",
    text: "公司：Acme\nhttps://example.com/news",
    files: [],
    senderName: "Alice"
  }, {});

  assert.equal(result.ok, true);
  assert.equal(result.payload.companyName, "Acme");
  assert.equal(result.payload.materials.length, 1);
  assert.equal(result.payload.materials[0].publicPages[0].title, "Acme funding");
  assert.equal(result.urls[0], "https://example.com/news");
  assert.deepEqual(audits, []);
});

test("pending material flow resolves existing company and submits cached event", async () => {
  const sent = [];
  const accepted = [];
  let pending = {
    stage: "ask_company",
    event: { messageId: "source_msg", text: "资料正文", files: [], senderName: "Alice" }
  };
  const service = createFeishuPendingMaterialFlowService({
    acceptIngest: async (payload) => {
      accepted.push(payload);
      return { ok: true, accepted: true, jobId: "job_source" };
    },
    audit: { record: async () => {} },
    buildIngestPayloadFromEvent: async (_event, _config, options) => ({
      ok: true,
      payload: { companyName: options.companyName, uploader: "Alice", materials: [{ title: "m" }] },
      files: [],
      urls: []
    }),
    clearPendingMaterialIngest: () => { pending = null; },
    getActiveConversation: () => null,
    getPendingCreation: () => null,
    getPendingMaterialIngest: () => pending,
    handleActiveCompanyQuestion: async () => assert.fail("active question should not run"),
    handleCompanyFieldQuestion: async () => assert.fail("field question should not run"),
    handleMissingActiveCompanyPrompt: async () => assert.fail("missing prompt should not run"),
    readConnectorState: async () => ({
      entries: [{ id: "e1", type: "公司", status: "已发布", title: "Acme" }],
      drafts: []
    }),
    readState: async () => ({}),
    sendFeishuTextMessage: async ({ text }) => {
      sent.push(text);
      return { ok: true };
    },
    setPendingMaterialIngest: () => {},
    updatePendingMaterialIngest: () => {}
  });

  const result = await service.handlePendingMaterialCompanySelection({
    event: { messageId: "reply_msg", text: "Acme", files: [], senderName: "Alice" },
    config: {},
    transport: "webhook"
  });

  assert.equal(result.ok, true);
  assert.equal(result.pendingCompanyResolved, true);
  assert.equal(result.companyName, "Acme");
  assert.equal(accepted[0].event.messageId, "source_msg");
  assert.match(sent[0], /追加到现有企业数据/);
  assert.equal(pending, null);
});

test("source command flow deletes selected source ref through workflow service", async () => {
  const audits = [];
  const removals = [];
  const service = createFeishuSourceCommandFlowService({
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    entryWorkflowService: {
      removeEntrySourceRef: async (payload) => {
        removals.push(payload);
        return { ok: true };
      }
    },
    getActiveConversation: () => ({ entryId: "e1", companyName: "Acme" }),
    readConnectorState: async () => ({
      entries: [{ id: "e1", type: "公司", status: "已发布", title: "Acme", sourceIds: ["s1"] }],
      sources: [{ id: "s1", title: "Acme source", path: "https://example.com/source" }]
    }),
    readState: async () => ({}),
    sendFeishuTextMessage: async ({ text }) => ({ ok: true, text }),
    setActiveConversation: () => {}
  });

  const result = await service.handleSourceCommand({
    event: { messageId: "m1", text: "/source delete S1", senderName: "Alice" },
    config: {},
    transport: "webhook",
    command: { action: "delete", index: 1 },
    slash: true
  });

  assert.equal(result.ok, true);
  assert.equal(result.deleted, true);
  assert.equal(removals[0].entryId, "e1");
  assert.equal(removals[0].sourceId, "s1");
  assert.equal(audits[0].type, "connector.feishu.source_delete");
});

test("entry delivery service sends completion context for resolved entry", async () => {
  const active = [];
  const sent = [];
  const audits = [];
  const service = createFeishuEntryDeliveryService({
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    fetchImpl: async () => ({}),
    readConnectorState: async () => ({}),
    readState: async () => ({}),
    sendFeishuTextMessage: async ({ text }) => {
      sent.push(text);
      return { ok: true };
    },
    setActiveConversation: (event, entry) => active.push({ event, entry })
  });

  const result = await service.notifyIngestCompletion({
    event: { messageId: "m1", senderName: "Alice" },
    config: {},
    transport: "webhook",
    jobId: "job_1",
    companyName: "Acme",
    result: {
      ok: true,
      entryId: "e1",
      state: { entries: [{ id: "e1", type: "公司", status: "已发布", title: "Acme", content: "简介" }] }
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.entryId, "e1");
  assert.equal(active[0].entry.title, "Acme");
  assert.match(sent[0], /当前已切换到「Acme」公司对话/);
  assert.equal(audits.at(-1).type, "connector.feishu.ingest.done");
});

test("qa flow starts background answer job with recent conversation history", async () => {
  const audits = [];
  const answers = [];
  const tasks = [];
  const service = createFeishuQaFlowService({
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    getActiveConversation: () => ({ entryId: "e1", companyName: "Acme" }),
    getRecentConversationHistory: () => [{ role: "user", content: "上一轮" }],
    qaService: {
      answerQuestion: async (payload) => {
        answers.push(payload);
        return { ok: true, answer: "答案" };
      }
    },
    rememberConversationMessage: () => {},
    selectionHandler: { rememberQaSelectionList: () => {} },
    sendFeishuTextMessage: async () => ({ ok: true }),
    startBackgroundJob: (jobId, task) => {
      tasks.push(task());
      return { jobId };
    }
  });

  const result = await service.handleActiveCompanyQuestion({
    event: { messageId: "m1", text: "CEO 是谁", senderName: "Alice" },
    config: {},
    transport: "webhook"
  });

  assert.equal(result.ok, true);
  assert.equal(result.jobId, "job_feishu_qa_m1");
  await tasks[0];
  assert.equal(answers[0].entryId, "e1");
  assert.equal(answers[0].conversationHistory.length, 1);
  assert.equal(audits[0].type, "connector.feishu.company_qa");
});
