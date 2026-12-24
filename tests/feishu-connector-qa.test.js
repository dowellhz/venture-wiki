const { getTestFeishuConnections } = require("./helpers/feishu-env.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFeishuConnector,
  isPlainQuestionForActiveCompany,
  conversationKey,
  conversationPrivateKey,
  conversationSharedKey,
  formatQaReply,
  isCreationConfirmation,
  isQuestionLikeText,
  looksLikeCompanyFieldQuestion,
  isGenericCompanyFieldText
} = require("../connectors/feishu-connector.js");

test("Feishu active question helpers", () => {
  assert.equal(isPlainQuestionForActiveCompany({ text: "CEO是谁？", files: [] }), true);
  assert.equal(isPlainQuestionForActiveCompany({ text: "公司：星辰天合", files: [] }), false);
  assert.equal(conversationKey({ chatId: "oc_1", senderId: "ou_1" }), "default:chat:oc_1");
  assert.equal(conversationSharedKey({ connectionId: "feishu-a", chatId: "oc_1", senderOpenId: "ou_1" }), "feishu-a:chat:oc_1");
  assert.equal(conversationPrivateKey({ connectionId: "feishu-a", chatId: "oc_1", senderOpenId: "ou_1" }), "feishu-a:private:oc_1:user:ou_1");
  assert.equal(isCreationConfirmation("建立"), true);
  assert.equal(isQuestionLikeText("CEO"), true);
  assert.equal(isGenericCompanyFieldText("融资历史"), true);
  assert.match(formatQaReply({ companyName: "星辰天合" }, { ok: true, answer: "答案", citations: [{ id: "C1" }] }), /引用：C1/);
  assert.match(formatQaReply({ companyName: "诺亦腾机器人" }, { ok: true, engine: "model-fallback", answer: "模型直接回答", citations: [] }), /^【Wiki机器人 · 问答】/);
  assert.match(formatQaReply({ companyName: "星辰天合" }, { ok: true, answer: "", citations: [] }), /补充资料/);
  assert.match(formatQaReply({ companyName: "星辰天合" }, { ok: false, error: "no chunks" }), /当前没有足够内容/);
});


test("Feishu handles company field question without active context", async () => {
  const jobs = [];
  const audits = [];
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
        title: "星辰天合",
        type: "公司",
        status: "已发布",
        companyIntro: "3. 创始团队\n创始人兼CEO胥昕，曾任新浪网技术经理。"
      }]
    }),
    qaService: {
      answerQuestion: async ({ entryId, question }) => ({
        ok: true,
        entryId,
        answer: "胥昕是星辰天合创始人兼 CEO。",
        citations: [{ id: "S1" }],
        question
      })
    },
    intentRouterService: {
      classifyMessage: async () => ({ ok: true, intent: "company_field_question", confidence: 0.91, companyName: "星辰天合", question: "CEO是谁" })
    },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00",
    fetchImpl: async (url, options = {}) => {
      if (String(url).includes("/auth/v3/tenant_access_token")) return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      return { ok: true, json: async () => ({ code: 0, options }) };
    }
  });

  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_intent_company_field",
      message_id: "om_intent_company_field",
      message_type: "text",
      content: JSON.stringify({ text: "星辰天合 CEO是谁" })
    }
  });

  assert.equal(result.qa, true);
  assert.equal(result.companyName, "星辰天合");
  assert.equal(jobs.length, 1);
  await jobs[0].task();
  assert.equal(audits.some((item) => item.type === "connector.feishu.company_qa"), true);
});

test("Feishu routes mentioned company field question to scoped QA", async () => {
  const jobs = [];
  let qaPayload = null;
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async (payload) => ({ ok: true, payload }) },
    startBackgroundJob: (jobId, task) => {
      jobs.push({ jobId, task });
      return { ok: true, accepted: true, jobId, status: "running" };
    },
    appendAuditEvent: async () => {},
    readState: async () => ({
      entries: [{
        id: "entry_xsky",
        title: "星辰天合",
        type: "公司",
        status: "已发布",
        companyAliases: "XSKY",
        companyIntro: "融资与股东\n股东包括胥昕、红杉中国等。"
      }]
    }),
    qaService: {
      answerQuestion: async (payload) => {
        qaPayload = payload;
        return { ok: true, answer: "星辰天合股东包括胥昕、红杉中国等。", citations: [{ id: "S1" }] };
      }
    },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026/6/16 12:00:00",
    fetchImpl: async (url) => {
      if (String(url).includes("/auth/v3/tenant_access_token")) return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      return { ok: true, json: async () => ({ code: 0 }) };
    }
  });

  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_company_field_question",
      message_id: "om_company_field_question",
      message_type: "text",
      content: JSON.stringify({ text: "列出星辰天合的股东" })
    }
  });

  assert.equal(result.qa, true);
  assert.equal(result.companyName, "星辰天合");
  assert.equal(jobs.length, 1);
  await jobs[0].task();
  assert.equal(qaPayload.entryId, "entry_xsky");
  assert.equal(qaPayload.question, "列出星辰天合的股东");
  assert(qaPayload.conversationHistory.some((item) => item.text.includes("列出星辰天合的股东")));
});

test("company field question helper detects shareholder request", () => {
  assert.equal(looksLikeCompanyFieldQuestion({ text: "列出星辰天合的股东" }), true);
});

test("Feishu agentic active-company question without context asks for company instead of ingesting", async () => {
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
    readState: async () => ({ entries: [] }),
    intentRouterService: {
      classifyMessage: async () => ({
        ok: true,
        intent: "active_company_question",
        confidence: 0.95,
        question: "公司的销售客户主要有哪些？"
      })
    },
    id: (prefix) => prefix + "_1",
    now: () => "2026/6/17 00:20:00",
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, options });
      if (String(url).includes("/auth/v3/tenant_access_token")) return { ok: true, json: async () => ({ tenant_access_token: "tenant-token" }) };
      return { ok: true, json: async () => ({ code: 0 }) };
    }
  });

  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_agentic_no_context",
      message_id: "om_agentic_no_context",
      message_type: "text",
      content: JSON.stringify({ text: "公司的销售客户主要有哪些？" })
    }
  });

  assert.equal(result.guidance, true);
  assert.equal(jobs.length, 0);
  assert.match(requests.at(-1).options.body, /还没有选定公司/);
});
