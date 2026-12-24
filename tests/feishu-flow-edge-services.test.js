const test = require("node:test");
const assert = require("node:assert/strict");
const { getRawFeishuConnections } = require("../shared/runtime-config.js");
const { testEnv } = require("./helpers/env.js");

const { createFeishuConnector } = require("../connectors/feishu-connector.js");
const { createFeishuEntryDeliveryService } = require("../connectors/feishu/entry-delivery-service.js");
const { createFeishuPendingMaterialFlowService } = require("../connectors/feishu/pending-material-flow-service.js");

test("connector assembly routes source slash command through source flow", async () => {
  const previous = {
    FEISHU_ENABLED: testEnv.FEISHU_ENABLED,
    FEISHU_APP_ID: testEnv.FEISHU_APP_ID,
    FEISHU_APP_SECRET: testEnv.FEISHU_APP_SECRET
  };
  testEnv.FEISHU_ENABLED = "1";
  testEnv.FEISHU_APP_ID = "app-id";
  testEnv.FEISHU_APP_SECRET = "app-secret";
  const audits = [];
  try {
    const connector = createFeishuConnector({
    getRawFeishuConnections,
      ingestService: { ingestMaterials: async () => ({ ok: true }) },
      startBackgroundJob: () => ({ jobId: "job_1" }),
      appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
      readState: async () => ({
        entries: [{ id: "e1", type: "公司", status: "已发布", title: "Acme", sourceIds: ["s1"] }],
        sources: [{ id: "s1", title: "Acme source", path: "https://example.com/a" }]
      }),
      fetchImpl: async (url) => {
        if (String(url).includes("/auth/v3/tenant_access_token")) {
          return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
        }
        return { ok: true, json: async () => ({ code: 0 }) };
      }
    });

    await connector.handleLongConnectionEvent(feishuTextEvent("m0", "公司：Acme", "chat-route"));
    const result = await connector.handleLongConnectionEvent(feishuTextEvent("m1", "/source", "chat-route"));

    assert.equal(result.sourceCommand, true);
    assert.equal(result.action, "list");
    assert.equal(audits.at(-1).type, "connector.feishu.source_list");
  } finally {
    restoreEnv(previous);
  }
});

test("pending material flow cancels and clears state", async () => {
  const sent = [];
  let cleared = false;
  const service = createPendingMaterialService({
    getPendingMaterialIngest: () => ({ stage: "ask_company", event: { messageId: "source_msg", text: "资料" } }),
    clearPendingMaterialIngest: () => { cleared = true; },
    sendFeishuTextMessage: async ({ text }) => {
      sent.push(text);
      return { ok: true };
    }
  });

  const result = await service.handlePendingMaterialCompanySelection({
    event: { messageId: "reply_msg", text: "取消", files: [] },
    config: {},
    transport: "webhook"
  });

  assert.equal(result.pendingMaterialCancelled, true);
  assert.equal(cleared, true);
  assert.match(sent[0], /已取消/);
});

test("pending material flow clears old pending state when new material arrives", async () => {
  let cleared = false;
  const service = createPendingMaterialService({
    getPendingMaterialIngest: () => ({ stage: "ask_company", event: { messageId: "old_msg", text: "旧资料" } }),
    clearPendingMaterialIngest: () => { cleared = true; }
  });

  const result = await service.handlePendingMaterialCompanySelection({
    event: { messageId: "new_msg", text: "https://example.com/new", files: [] },
    config: {},
    transport: "webhook"
  });

  assert.equal(result, null);
  assert.equal(cleared, true);
});

test("pending material flow asks before creating an unknown company", async () => {
  const patches = [];
  const sent = [];
  const service = createPendingMaterialService({
    getPendingMaterialIngest: () => ({ stage: "ask_company", event: { messageId: "source_msg", text: "资料" } }),
    readState: async () => ({}),
    readConnectorState: async () => ({ entries: [], drafts: [] }),
    updatePendingMaterialIngest: (_event, patch) => patches.push(patch),
    sendFeishuTextMessage: async ({ text }) => {
      sent.push(text);
      return { ok: true };
    }
  });

  const result = await service.handlePendingMaterialCompanySelection({
    event: { messageId: "reply_msg", text: "公司：NewCo", files: [] },
    config: {},
    transport: "webhook"
  });

  assert.equal(result.pendingCreateCompany, true);
  assert.deepEqual(patches[0], { stage: "confirm_create", companyName: "NewCo" });
  assert.match(sent[0], /是否创建新公司/);
});

test("pending material flow force-creates company after confirm_create confirmation", async () => {
  const accepted = [];
  let cleared = false;
  const service = createPendingMaterialService({
    getPendingMaterialIngest: () => ({
      stage: "confirm_create",
      companyName: "NewCo",
      event: { messageId: "source_msg", text: "资料", cachedFiles: [] }
    }),
    buildIngestPayloadFromEvent: async (_event, _config, options) => ({
      ok: true,
      payload: { companyName: options.companyName, uploader: "Alice", materials: [{ title: "m" }] },
      files: [],
      urls: []
    }),
    acceptIngest: async (payload) => {
      accepted.push(payload);
      return { ok: true, accepted: true, jobId: "job_1" };
    },
    clearPendingMaterialIngest: () => { cleared = true; }
  });

  const result = await service.handlePendingMaterialCompanySelection({
    event: { messageId: "reply_msg", text: "确认", files: [] },
    config: {},
    transport: "webhook"
  });

  assert.equal(result.pendingCompanyResolved, true);
  assert.equal(result.companyName, "NewCo");
  assert.equal(accepted[0].parsed.payload.companyName, "NewCo");
  assert.equal(cleared, true);
});

test("entry delivery service reports ingest failure without PDF work", async () => {
  const sent = [];
  const audits = [];
  const service = createEntryDeliveryService({ sent, audits });

  const result = await service.notifyIngestCompletion({
    event: { messageId: "m1", senderName: "Alice" },
    config: {},
    transport: "webhook",
    jobId: "job_1",
    companyName: "Acme",
    result: { ok: false, error: "boom" }
  });

  assert.equal(result.ok, false);
  assert.match(sent[0], /入库失败：boom/);
  assert.equal(audits[0].type, "connector.feishu.ingest.done.failed");
});

test("entry delivery service reports no_entry when ingest result cannot be resolved", async () => {
  const sent = [];
  const audits = [];
  const service = createEntryDeliveryService({ sent, audits });

  const result = await service.notifyIngestCompletion({
    event: { messageId: "m1", senderName: "Alice" },
    config: {},
    transport: "webhook",
    jobId: "job_1",
    companyName: "Acme",
    result: { ok: true, entryId: "missing", state: { entries: [] } }
  });

  assert.equal(result.ok, false);
  assert.match(sent[0], /没有找到可发送的公司详情 PDF/);
  assert.equal(audits[0].type, "connector.feishu.ingest.done.no_entry");
});

test("entry delivery service keeps text notification when PDF rendering fails", async () => {
  const sent = [];
  const audits = [];
  const service = createEntryDeliveryService({
    sent,
    audits,
    entryPdfService: { renderEntryPdf: async () => ({ ok: false, error: "pdf down" }) }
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
      state: { entries: [{ id: "e1", type: "公司", status: "已发布", title: "Acme" }] }
    }
  });

  assert.equal(result.ok, true);
  assert.match(sent[0], /当前已切换到「Acme」公司对话/);
  assert.equal(audits.at(-1).type, "connector.feishu.ingest.done");
  assert.equal(audits.at(-1).detail.pdfError, "pdf down");
});

function createPendingMaterialService(overrides = {}) {
  return createFeishuPendingMaterialFlowService({
    acceptIngest: async () => ({ ok: true, accepted: true }),
    audit: { record: async () => {} },
    buildIngestPayloadFromEvent: async () => ({ ok: true, payload: { companyName: "Acme", materials: [] }, files: [], urls: [] }),
    clearPendingMaterialIngest: () => {},
    getActiveConversation: () => null,
    getPendingCreation: () => null,
    getPendingMaterialIngest: () => null,
    handleActiveCompanyQuestion: async () => null,
    handleCompanyFieldQuestion: async () => null,
    handleMissingActiveCompanyPrompt: async () => null,
    readConnectorState: async () => ({ entries: [], drafts: [] }),
    sendFeishuTextMessage: async () => ({ ok: true }),
    setPendingMaterialIngest: () => {},
    updatePendingMaterialIngest: () => {},
    ...overrides
  });
}

function createEntryDeliveryService({ sent = [], audits = [], entryPdfService = null } = {}) {
  return createFeishuEntryDeliveryService({
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    entryPdfService,
    fetchImpl: async () => ({}),
    readConnectorState: async () => ({}),
    readState: async () => ({}),
    sendFeishuTextMessage: async ({ text }) => {
      sent.push(text);
      return { ok: true };
    },
    setActiveConversation: () => {}
  });
}

function feishuTextEvent(messageId, text, chatId = "chat1") {
  return {
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: chatId,
      message_id: messageId,
      message_type: "text",
      content: JSON.stringify({ text })
    }
  };
}

function restoreEnv(previous) {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete testEnv[key];
    else testEnv[key] = value;
  }
}
