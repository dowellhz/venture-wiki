const { getTestFeishuConnections } = require("./helpers/feishu-env.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFeishuConnector,

} = require("../connectors/feishu-connector.js");

test("Feishu upload material asks confirmation when it matches existing company names and aliases", async () => {
  const jobs = [];
  const audits = [];
  const requests = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async (payload) => ({ ok: true, payload }) },
    startBackgroundJob: (jobId, task) => {
      jobs.push({ jobId, task });
      return { ok: true, accepted: true, jobId, status: "running" };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    readState: async () => ({
      entries: [{
        id: "entry_xsky",
        title: "北京星辰天合科技股份有限公司",
        type: "公司",
        status: "已发布",
        companyAliases: "XSKY\n星辰天合"
      }]
    }),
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

  const pending = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_upload_match",
      message_id: "om_upload_match",
      message_type: "text",
      content: JSON.stringify({ text: "请把这份 XSKY 投资备忘录入库：https://example.com/memo" })
    }
  });

  assert.equal(pending.pendingCompany, true);
  assert.equal(pending.replied, true);
  assert.equal(jobs.length, 0);
  assert.match(requests.at(-1).options.body, /是否入库到企业数据/);

  const confirmed = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_upload_match",
      message_id: "om_upload_confirm",
      message_type: "text",
      content: JSON.stringify({ text: "确认" })
    }
  });
  assert.equal(confirmed.askCompany, true);
  assert.match(requests.at(-1).options.body, /请回复企业名称/);

  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_upload_match",
      message_id: "om_upload_company",
      message_type: "text",
      content: JSON.stringify({ text: "XSKY" })
    }
  });
  assert.equal(result.accepted, true);
  assert.equal(result.companyName, "北京星辰天合科技股份有限公司");
  assert.equal(jobs.length, 1);
  assert.equal(audits.at(-1).type, "connector.feishu.ingest");
});

test("Feishu upload material asks for company when no local match, then ingests after reply", async () => {
  const jobs = [];
  const requests = [];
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
        if (pending?.material && event.text === "继续吧") return { ok: true, intent: "confirm", confidence: 0.92 };
        if (pending?.material && event.text === "没问题") return { ok: true, intent: "confirm", confidence: 0.92 };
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

  const pending = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_upload_pending",
      message_id: "om_upload_pending",
      message_type: "text",
      content: JSON.stringify({ text: "这是一份新资料：https://example.com/new-company" })
    }
  });
  assert.equal(pending.pendingCompany, true);
  assert.match(requests.at(-1).options.body, /是否入库到企业数据/);
  assert.equal(jobs.length, 0);

  const confirmed = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_upload_pending",
      message_id: "om_upload_confirm",
      message_type: "text",
      content: JSON.stringify({ text: "继续吧" })
    }
  });
  assert.equal(confirmed.askCompany, true);
  assert.match(requests.at(-1).options.body, /请回复企业名称/);

  const createPrompt = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_upload_pending",
      message_id: "om_upload_company",
      message_type: "text",
      content: JSON.stringify({ text: "公司：新公司" })
    }
  });
  assert.equal(createPrompt.pendingCreateCompany, true);
  assert.match(requests.at(-1).options.body, /是否创建新公司/);

  const accepted = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_upload_pending",
      message_id: "om_upload_create_confirm",
      message_type: "text",
      content: JSON.stringify({ text: "没问题" })
    }
  });
  assert.equal(accepted.accepted, true);
  assert.equal(accepted.pendingCompanyResolved, true);
  assert.equal(accepted.companyName, "新公司");
  assert.equal(jobs.length, 1);
  assert.match(requests.at(-1).options.body, /已按「新公司」创建新公司入库任务/);
});

test("Feishu URL material fetches body before choosing company", async () => {
  const jobs = [];
  let ingestedPayload = null;
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: {
      ingestMaterials: async (payload) => {
        ingestedPayload = payload;
        return { ok: true, payload };
      }
    },
    startBackgroundJob: (jobId, task) => {
      jobs.push({ jobId, task });
      return { ok: true, accepted: true, jobId, status: "running" };
    },
    appendAuditEvent: async () => {},
    readState: async () => ({
      entries: [
        { id: "entry_old", title: "卡诺普机器人", type: "公司", status: "已发布", companyAliases: "卡诺普" },
        { id: "entry_xsky", title: "星辰天合", type: "公司", status: "已发布", companyAliases: "XSKY\n星辰天合" }
      ]
    }),
    crawlerService: {
      fetchPublicPage: async (url) => ({
        url,
        title: "XSKY 融资新闻",
        text: "北京星辰天合科技股份有限公司 XSKY 是企业级 AI 存储公司，近期完成融资。",
        rawMarkdown: "# XSKY 融资新闻\n\n北京星辰天合科技股份有限公司 XSKY 是企业级 AI 存储公司，近期完成融资。",
        extractionEngine: "crawl4ai"
      })
    },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00",
    fetchImpl: async (url) => {
      if (String(url).includes("/auth/v3/tenant_access_token")) {
        return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      }
      return { ok: true, json: async () => ({ code: 0 }) };
    }
  });

  await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_url_body_match_v2",
      message_id: "om_set_old_company",
      message_type: "text",
      content: JSON.stringify({ text: "公司：卡诺普机器人" })
    }
  });
  const pending = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_url_body_match_v2",
      message_id: "om_url_body_match",
      message_type: "text",
      content: JSON.stringify({ text: "https://example.com/xsky-news" })
    }
  });

  assert.equal(pending.pendingCompany, true);
  assert.equal(jobs.length, 0);

  const confirmed = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_url_body_match_v2",
      message_id: "om_url_body_confirm",
      message_type: "text",
      content: JSON.stringify({ text: "确认" })
    }
  });
  assert.equal(confirmed.askCompany, true);

  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_url_body_match_v2",
      message_id: "om_url_body_company",
      message_type: "text",
      content: JSON.stringify({ text: "XSKY" })
    }
  });
  assert.equal(result.accepted, true);
  assert.equal(result.companyName, "星辰天合");
  assert.equal(jobs.length, 1);
  await jobs[0].task({});
  assert.equal(ingestedPayload.companyName, "星辰天合");
  assert.match(ingestedPayload.materials[0].text, /北京星辰天合科技股份有限公司/);
  assert.equal(ingestedPayload.materials[0].publicPages.length, 1);
});
