const { getTestFeishuConnections } = require("./helpers/feishu-env.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFeishuConnector,

} = require("../connectors/feishu-connector.js");

test("Feishu missing company prompt can be confirmed to auto create and publish", async () => {
  const requests = [];
  const audits = [];
  const jobs = [];
  const state = { entries: [], drafts: [] };
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: {
      ingestMaterials: async (payload) => {
        state.drafts.push({
          id: "draft_new",
          title: payload.companyName,
          type: "公司",
          status: "待审核",
          summary: `${payload.companyName}摘要`,
          companyIntro: `${payload.companyName}是一家自动生成的公司档案。`,
          sourceIds: ["src_new"]
        });
        return { ok: true, state, addedDrafts: 1 };
      }
    },
    entryWorkflowService: {
      autoFixDraft: async () => ({ ok: true }),
      approveDraft: async ({ draftId }) => {
        const draft = state.drafts.find((item) => item.id === draftId);
        state.drafts = state.drafts.filter((item) => item.id !== draftId);
        state.entries.push({ ...draft, id: "entry_new", status: "已发布" });
        return { ok: true, entryId: "entry_new", state };
      }
    },
    startBackgroundJob: (jobId, task) => {
      const promise = task({});
      jobs.push(promise);
      return { ok: true, jobId };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    readState: async () => state,
    intentRouterService: {
      classifyMessage: async ({ event, pending }) => {
        if (pending?.creation && event.text === "确立") return { ok: true, intent: "confirm", confidence: 0.93 };
        return { ok: true, intent: "unknown", confidence: 0.1 };
      }
    },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00",
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, options });
      if (String(url).includes("/auth/v3/tenant_access_token")) {
        return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      }
      return { ok: true, json: async () => ({ code: 0 }) };
    }
  });

  const miss = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_create",
      message_id: "om_missing_company",
      message_type: "text",
      content: JSON.stringify({ text: "公司：不存在公司" })
    }
  });
  assert.equal(miss.found, false);
  assert.match(requests.at(-1).options.body, /是否建立这个公司的档案/);

  const confirmed = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_create",
      message_id: "om_confirm_create",
      message_type: "text",
      content: JSON.stringify({ text: "确立" })
    }
  });
  assert.equal(confirmed.create, true);
  await Promise.all(jobs);
  assert.equal(state.entries.length, 1);
  assert.match(requests.at(-1).options.body, /不存在公司是一家自动生成的公司档案/);
  assert(audits.some((item) => item.type === "connector.feishu.company_create.done"));
});

test("Feishu auto create treats auto-published ingest result as success", async () => {
  const requests = [];
  const audits = [];
  const jobs = [];
  const state = { entries: [], drafts: [] };
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: {
      ingestMaterials: async (payload) => {
        state.entries.push({
          id: "entry_auto_published",
          title: payload.companyName,
          type: "公司",
          status: "已发布",
          summary: `${payload.companyName}摘要`,
          companyIntro: `${payload.companyName}已由入库流程自动发布。`,
          sourceIds: ["src_auto"]
        });
        return { ok: true, state, addedDrafts: 1 };
      }
    },
    entryWorkflowService: {
      autoFixDraft: async () => ({ ok: true }),
      approveDraft: async () => {
        throw new Error("auto-published entries should not be approved again");
      }
    },
    startBackgroundJob: (jobId, task) => {
      const promise = task({});
      jobs.push(promise);
      return { ok: true, jobId };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    readState: async () => state,
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00",
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, options });
      if (String(url).includes("/auth/v3/tenant_access_token")) {
        return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      }
      return { ok: true, json: async () => ({ code: 0 }) };
    }
  });

  await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_auto_publish_create",
      message_id: "om_auto_publish_missing",
      message_type: "text",
      content: JSON.stringify({ text: "公司：深势科技" })
    }
  });
  const confirmed = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_auto_publish_create",
      message_id: "om_auto_publish_confirm",
      message_type: "text",
      content: JSON.stringify({ text: "确认" })
    }
  });

  assert.equal(confirmed.create, true);
  await Promise.all(jobs);
  assert.equal(state.entries.length, 1);
  assert.match(requests.at(-1).options.body, /深势科技已由入库流程自动发布/);
  assert(audits.some((item) => item.type === "connector.feishu.company_create.done"));
  assert(!audits.some((item) => item.type === "connector.feishu.company_create.failed"));
});

test("Feishu intent router unknown result falls back to original material prompt", async () => {
  const requests = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async (payload) => ({ ok: true, payload }) },
    startBackgroundJob: (jobId) => ({ ok: true, accepted: true, jobId, status: "running" }),
    appendAuditEvent: async () => {},
    readState: async () => ({ entries: [] }),
    intentRouterService: { classifyMessage: async () => ({ ok: true, intent: "unknown", confidence: 0.2 }) },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00",
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, options });
      if (String(url).includes("/auth/v3/tenant_access_token")) return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      return { ok: true, json: async () => ({ code: 0 }) };
    }
  });

  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_intent_unknown",
      message_id: "om_intent_unknown",
      message_type: "text",
      content: JSON.stringify({ text: "帮我看看 https://example.com/company-news" })
    }
  });

  assert.equal(result.pendingCompany, true);
  assert.match(requests.at(-1).options.body, /是否入库到企业数据/);
});

test("Feishu pending material reply uses agentic intent before accepting a company name", async () => {
  const requests = [];
  const jobs = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async (payload) => ({ ok: true, payload }) },
    startBackgroundJob: (jobId, task) => {
      jobs.push({ jobId, task });
      return { ok: true, accepted: true, jobId, status: "running" };
    },
    appendAuditEvent: async () => {},
    readState: async () => ({ entries: [], drafts: [] }),
    intentRouterService: {
      classifyMessage: async ({ event, pending }) => {
        if (pending?.material && event.text === "我问销售数据") {
          return { ok: true, intent: "active_company_question", confidence: 0.94, question: "销售数据" };
        }
        return { ok: true, intent: "unknown", confidence: 0.1 };
      }
    },
    id: (prefix) => prefix + "_1",
    now: () => "2026/6/17 00:20:00",
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, options });
      if (String(url).includes("/auth/v3/tenant_access_token")) return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      return { ok: true, json: async () => ({ code: 0 }) };
    }
  });

  const pending = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_pending_agentic_question",
      message_id: "om_pending_agentic_material",
      message_type: "text",
      content: JSON.stringify({ text: "这是一份新资料：https://example.com/new-company" })
    }
  });
  assert.equal(pending.pendingCompany, true);

  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_pending_agentic_question",
      message_id: "om_pending_agentic_question",
      message_type: "text",
      content: JSON.stringify({ text: "我问销售数据" })
    }
  });

  assert.equal(result.guidance, true);
  assert.equal(jobs.length, 0);
  assert.match(requests.at(-1).options.body, /还没有选定公司/);
});
