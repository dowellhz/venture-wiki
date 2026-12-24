const { getTestFeishuConnections } = require("./helpers/feishu-env.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFeishuConnector,

} = require("../connectors/feishu-connector.js");

test("Feishu /com command returns full company info and switches context", async () => {
  const requests = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: () => ({ ok: true, jobId: "job_1" }),
    appendAuditEvent: async () => {},
    readState: async () => ({
      entries: [{
        id: "entry_1",
        title: "星辰天合",
        type: "公司",
        status: "已发布",
        summary: "摘要",
        companyIntro: "星辰天合是一家企业级 AI 存储公司。"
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

  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_com",
      message_id: "om_com",
      message_type: "text",
      content: JSON.stringify({ text: "/com 星辰天合" })
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.query, true);
  assert.equal(result.found, true);
  assert.match(requests.at(-1).options.body, /星辰天合是一家企业级 AI 存储公司/);
});

test("Feishu slash commands are global and keep active company context", async () => {
  const requests = [];
  const qaCalls = [];
  const jobs = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: (jobId, task) => {
      jobs.push({ jobId, task });
      return { ok: true, jobId };
    },
    appendAuditEvent: async () => {},
    readState: async () => ({
      entries: [{
        id: "entry_sangfor",
        title: "杉岩数据",
        type: "公司",
        status: "已发布",
        companyIntro: "杉岩数据是对象存储公司。"
      }]
    }),
    qaService: {
      answerQuestion: async (payload) => {
        qaCalls.push(payload);
        return { ok: true, answer: "杉岩数据主要做对象存储。", citations: [] };
      }
    },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/20 09:00:00",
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
      chat_id: "oc_slash_global",
      message_id: "om_company",
      message_type: "text",
      content: JSON.stringify({ text: "/com 杉岩数据" })
    }
  });
  const unknown = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_slash_global",
      message_id: "om_unknown_slash",
      message_type: "text",
      content: JSON.stringify({ text: "/hekp" })
    }
  });
  assert.equal(unknown.command, true);
  assert.match(requests.at(-1).options.body, /【Wiki问答】/);
  assert.match(requests.at(-1).options.body, /指令错误/);

  const question = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_slash_global",
      message_id: "om_question_after_slash",
      message_type: "text",
      content: JSON.stringify({ text: "主要业务是什么？" })
    }
  });
  assert.equal(question.qa, true);
  await Promise.all(jobs.map((job) => job.task({})));
  assert.equal(qaCalls.at(-1).entryId, "entry_sangfor");
});
