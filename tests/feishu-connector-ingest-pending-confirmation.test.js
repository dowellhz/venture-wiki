const { getTestFeishuConnections } = require("./helpers/feishu-env.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFeishuConnector,

} = require("../connectors/feishu-connector.js");
test("Feishu pending material company-name stage does not run confirmation classifier first", async () => {
  const requests = [];
  const jobs = [];
  const classifierCalls = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async (payload) => ({ ok: true, payload }) },
    startBackgroundJob: (jobId, task) => {
      jobs.push({ jobId, task });
      return { ok: true, accepted: true, jobId, status: "running" };
    },
    appendAuditEvent: async () => {},
    readState: async () => ({
      entries: [{ id: "entry_1", title: "杉岩数据", type: "公司", status: "已发布" }],
      drafts: []
    }),
    intentRouterService: {
      classifyMessage: async ({ event, pending }) => {
        classifierCalls.push({ text: event.text, pending });
        if (pending?.material && event.text === "继续吧") return { ok: true, intent: "confirm", confidence: 0.92 };
        return { ok: true, intent: "unknown", confidence: 0.1 };
      }
    },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/20 09:00:00",
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, options });
      if (String(url).includes("/auth/v3/tenant_access_token")) return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      return { ok: true, json: async () => ({ code: 0 }) };
    }
  });

  const pending = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_pending_company_name_no_confirm",
      message_id: "om_pending_material",
      message_type: "text",
      content: JSON.stringify({ text: "这是一份资料：https://example.com/a" })
    }
  });
  assert.equal(pending.pendingCompany, true);

  const confirmed = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_pending_company_name_no_confirm",
      message_id: "om_pending_confirm",
      message_type: "text",
      content: JSON.stringify({ text: "继续吧" })
    }
  });
  assert.equal(confirmed.askCompany, true);

  const accepted = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_pending_company_name_no_confirm",
      message_id: "om_pending_company",
      message_type: "text",
      content: JSON.stringify({ text: "杉岩数据" })
    }
  });

  assert.equal(accepted.accepted, true);
  assert.equal(accepted.companyName, "杉岩数据");
  assert.equal(classifierCalls.filter((item) => item.text === "杉岩数据").length, 0);
  assert.equal(jobs.length, 1);
});

test("Feishu file material confirms ingest before asking for company", async () => {
  const jobs = [];
  const requests = [];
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
      entries: [{ id: "entry_xsky", title: "星辰天合", type: "公司", status: "已发布", companyAliases: "XSKY" }]
    }),
    intentRouterService: {
      classifyMessage: async ({ event }) => {
        if (!event.files?.length) return { ok: true, intent: "unknown", confidence: 0.1 };
        assert.equal(event.files[0].filename, "XSKY 股东资料.pdf");
        return { ok: true, intent: "ingest_material", confidence: 0.93, companyName: "星辰天合" };
      }
    },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00",
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, options });
      if (String(url).includes("/auth/v3/tenant_access_token")) return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      if (String(url).includes("/resources/file_key_xsky")) return { ok: true, arrayBuffer: async () => Buffer.from("pdf-bytes") };
      return { ok: true, json: async () => ({ code: 0 }) };
    }
  });

  const pending = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_ai_file_company",
      message_id: "om_ai_file_company",
      message_type: "file",
      content: JSON.stringify({ file_key: "file_key_xsky", file_name: "XSKY 股东资料.pdf", file_size: 9, mime_type: "application/pdf" })
    }
  });

  assert.equal(pending.pendingCompany, true);
  assert.match(requests.at(-1).options.body, /是否入库到企业数据/);
  assert.equal(jobs.length, 0);
  assert.equal(requests.filter((item) => String(item.url).includes("/resources/file_key_xsky")).length, 1);

  const confirmed = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_ai_file_company",
      message_id: "om_ai_file_confirm",
      message_type: "text",
      content: JSON.stringify({ text: "确认" })
    }
  });
  assert.equal(confirmed.askCompany, true);

  const accepted = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_ai_file_company",
      message_id: "om_ai_file_company_name",
      message_type: "text",
      content: JSON.stringify({ text: "星辰天合" })
    }
  });

  assert.equal(accepted.accepted, true);
  assert.equal(accepted.companyName, "星辰天合");
  assert.equal(jobs.length, 1);
  await jobs[0].task({});
  assert.equal(ingestedPayload.companyName, "星辰天合");
  assert.equal(ingestedPayload.sourceType, "飞书上传");
  assert.equal(ingestedPayload.materials[0].title, "XSKY 股东资料.pdf");
  assert.equal(ingestedPayload.materials[0].sourceType, "上传文件");
  assert.equal(ingestedPayload.materials[0].channel, "飞书");
  assert.equal(ingestedPayload.materials[0].dataBase64, Buffer.from("pdf-bytes").toString("base64"));
  assert.equal(requests.filter((item) => String(item.url).includes("/resources/file_key_xsky")).length, 1);
});
