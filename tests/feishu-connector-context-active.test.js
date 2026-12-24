const { getTestFeishuConnections } = require("./helpers/feishu-env.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFeishuConnector,

} = require("../connectors/feishu-connector.js");

test("Feishu remembers active company and answers following questions via QA", async () => {
  const requests = [];
  const qaCalls = [];
  const audits = [];
  const jobs = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: (jobId, task) => {
      const promise = task({});
      jobs.push(promise);
      return { ok: true, jobId };
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    readState: async () => ({
      entries: [{
        id: "entry_xsky",
        title: "星辰天合",
        type: "公司",
        status: "已发布",
        companyIntro: "星辰天合是企业级 AI 存储公司。"
      }]
    }),
    qaService: {
      answerQuestion: async (payload) => {
        qaCalls.push(payload);
        return { ok: true, answer: "星辰天合核心业务是分布式存储。", citations: [{ id: "C1" }] };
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

  await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_qa",
      message_id: "om_company_query_1",
      message_type: "text",
      content: JSON.stringify({ text: "公司：星辰天合" })
    }
  });
  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_qa",
      message_id: "om_question_1",
      message_type: "text",
      content: JSON.stringify({ text: "核心业务是什么？" })
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.qa, true);
  await Promise.all(jobs);
  assert.equal(qaCalls.length, 1);
  assert.equal(qaCalls[0].entryId, "entry_xsky");
  assert.equal(qaCalls[0].question, "核心业务是什么？");
  assert(qaCalls[0].conversationHistory.some((item) => item.text.includes("公司：星辰天合")));
  assert(qaCalls[0].conversationHistory.some((item) => item.text.includes("核心业务是什么")));
  assert.match(requests.at(-1).options.body, /星辰天合核心业务是分布式存储/);
  assert.equal(audits.at(-1).type, "connector.feishu.company_qa");
});

test("Feishu alias company query switches active company context", async () => {
  const qaCalls = [];
  const requests = [];
  const jobs = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: (jobId, task) => {
      const promise = task({});
      jobs.push(promise);
      return { ok: true, jobId };
    },
    appendAuditEvent: async () => {},
    readState: async () => ({
      entries: [
        {
          id: "entry_old",
          title: "卡诺普机器人",
          type: "公司",
          status: "已发布",
          companyIntro: "卡诺普机器人是一家工业机器人公司。"
        },
        {
          id: "entry_xsky",
          title: "北京星辰天合科技股份有限公司",
          type: "公司",
          status: "已发布",
          summary: "简称 XSKY 星辰天合",
          companyAliases: ["XSKY", "星辰天合"],
          companyIntroData: {
            basicInfo: {
              "公司名称": "北京星辰天合科技股份有限公司（XSKY 星辰天合）",
              "官网 / 产品链接": "https://www.xsky.com"
            }
          },
          companyIntro: "星辰天合是企业级 AI 存储公司。"
        }
      ]
    }),
    qaService: {
      answerQuestion: async (payload) => {
        qaCalls.push(payload);
        return { ok: true, answer: "回答", citations: [] };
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

  await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_alias_switch",
      message_id: "om_old_company",
      message_type: "text",
      content: JSON.stringify({ text: "公司：卡诺普机器人" })
    }
  });
  await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_alias_switch",
      message_id: "om_xsky_alias",
      message_type: "text",
      content: JSON.stringify({ text: "XSKY" })
    }
  });
  assert.match(requests.at(-1).options.body, /当前已切换到「北京星辰天合科技股份有限公司」公司对话/);
  await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_alias_switch",
      message_id: "om_xsky_question",
      message_type: "text",
      content: JSON.stringify({ text: "核心业务是什么？" })
    }
  });

  await Promise.all(jobs);
  assert.equal(qaCalls.length, 1);
  assert.equal(qaCalls[0].entryId, "entry_xsky");
});

test("Feishu field shorthand like CEO stays in active company QA instead of company lookup", async () => {
  const qaCalls = [];
  const jobs = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: (jobId, task) => {
      const promise = task({});
      jobs.push(promise);
      return { ok: true, jobId };
    },
    appendAuditEvent: async () => {},
    readState: async () => ({
      entries: [
        {
          id: "entry_sandunban",
          title: "三顿半",
          type: "公司",
          status: "已发布",
          companyIntro: "三顿半 CEO 信息。"
        },
        {
          id: "entry_xsky",
          title: "星辰天合",
          type: "公司",
          status: "已发布",
          companyIntro: "星辰天合公司介绍。"
        }
      ]
    }),
    qaService: {
      answerQuestion: async (payload) => {
        qaCalls.push(payload);
        return { ok: true, answer: "CEO 答案", citations: [] };
      }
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
      chat_id: "oc_ceo",
      message_id: "om_xsky_active",
      message_type: "text",
      content: JSON.stringify({ text: "公司：星辰天合" })
    }
  });
  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_ceo",
      message_id: "om_ceo_field",
      message_type: "text",
      content: JSON.stringify({ text: "CEO" })
    }
  });

  assert.equal(result.qa, true);
  await Promise.all(jobs);
  assert.equal(qaCalls.length, 1);
  assert.equal(qaCalls[0].entryId, "entry_xsky");
  assert.equal(qaCalls[0].question, "CEO");
  assert(qaCalls[0].conversationHistory.some((item) => item.text === "公司：星辰天合"));
  assert(qaCalls[0].conversationHistory.some((item) => item.text === "CEO"));
});
