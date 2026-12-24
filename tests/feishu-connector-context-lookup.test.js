const { getTestFeishuConnections } = require("./helpers/feishu-env.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFeishuConnector,
  extractPlainCompanyQuery,
  extractLocalCompanyLookupText,
  extractCompanyQueryCommand,
  findCompanyEntry,
  findCompanyRecord,
  findCompanyMentionRecord,
  buildCompanyIntroReply,
  normalizeCompanyLookupName,
  companyAliasCandidates,

} = require("../connectors/feishu-connector.js");

test("plain Feishu company name query replies with saved company intro", async () => {
  const requests = [];
  const audits = [];
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: () => ({ ok: true, jobId: "job_1" }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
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
      chat_id: "oc_1",
      message_id: "om_company_query",
      message_type: "text",
        content: JSON.stringify({ text: "星辰天合" })
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.query, true);
  assert.equal(result.found, true);
  assert.equal(result.replied, true);
  assert.equal(requests.length, 2);
  assert.match(requests[1].url, /receive_id_type=chat_id/);
  assert.match(requests[1].options.body, /星辰天合是一家企业级 AI 存储公司/);
  assert.equal(audits.some((item) => item.type === "feishu.local_state_projection_read" && item.detail.scope === "feishu.child.read"), true);
  assert.equal(audits.some((item) => item.type === "connector.feishu.company_query.hit"), true);
});

test("company query helpers match only simple company names", () => {
  assert.equal(extractPlainCompanyQuery({ text: "星辰天合", files: [] }), "星辰天合");
  assert.equal(extractLocalCompanyLookupText({ text: "星辰天合", files: [] }), "星辰天合");
  assert.equal(extractLocalCompanyLookupText({ text: "XSKY", files: [] }), "XSKY");
  assert.equal(extractLocalCompanyLookupText({ text: "CEO", files: [] }), "");
  assert.equal(extractCompanyQueryCommand({ text: "公司 星辰天合", files: [] }), "星辰天合");
  assert.equal(extractCompanyQueryCommand({ text: "公司　星辰天合", files: [] }), "星辰天合");
  assert.equal(extractCompanyQueryCommand({ text: "公司：XSKY", files: [] }), "XSKY");
  assert.equal(extractCompanyQueryCommand({ text: "公司:XSKY", files: [] }), "XSKY");
  assert.equal(extractCompanyQueryCommand({ text: "公司XSKY", files: [] }), "");
  assert.equal(extractCompanyQueryCommand({ text: "XSKY", files: [] }), "");
  assert.equal(extractCompanyQueryCommand({ text: "公司：CEO", files: [] }), "");
  assert.equal(extractPlainCompanyQuery({ text: "公司：星辰天合", files: [] }), "");
  assert.equal(extractPlainCompanyQuery({ text: "星辰天合 https://example.com", files: [] }), "");
  assert.equal(extractPlainCompanyQuery({ text: "公司CEO是谁", files: [] }), "");
  assert.equal(extractPlainCompanyQuery({ text: "CEO", files: [] }), "");
  assert.equal(extractPlainCompanyQuery({ text: "融资历史", files: [] }), "");
  const entry = findCompanyEntry({
    entries: [{ id: "1", title: "北京星辰天合科技股份有限公司", type: "公司", status: "已发布" }]
  }, "星辰天合");
  assert.equal(entry.id, "1");
  const mentioned = findCompanyMentionRecord({
    entries: [{
      id: "2",
      title: "北京星辰天合科技股份有限公司",
      type: "公司",
      status: "已发布",
      companyAliases: "XSKY"
    }]
  }, "请处理 XSKY 的投资 memo");
  assert.equal(mentioned.item.id, "2");
  assert.match(buildCompanyIntroReply({ title: "星辰天合", companyIntro: "## 公司介绍\n内容 [S1]" }), /内容 \[S1\]/);
});

test("Feishu deterministic guard keeps exact company lookup from LLM misroute", async () => {
  const requests = [];
  let classifyCalls = 0;
  const connector = createFeishuConnector({
    getRawFeishuConnections: getTestFeishuConnections,
    ingestService: { ingestMaterials: async () => ({ ok: true }) },
    startBackgroundJob: () => ({ ok: true, jobId: "job_1" }),
    appendAuditEvent: async () => {},
    readState: async () => ({
      entries: [{
        id: "entry_1",
        title: "杉岩数据",
        type: "公司",
        status: "已发布",
        summary: "摘要",
        companyIntro: "杉岩数据是一家对象存储公司。"
      }]
    }),
    intentRouterService: {
      classifyMessage: async () => {
        classifyCalls += 1;
        return { ok: true, intent: "active_company_question", confidence: 0.99, question: "误判问题" };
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

  const result = await connector.handleLongConnectionEvent({
    sender: { sender_id: { open_id: "ou_1" } },
    message: {
      chat_id: "oc_guard_lookup",
      message_id: "om_guard_lookup",
      message_type: "text",
      content: JSON.stringify({ text: "杉岩数据" })
    }
  });

  assert.equal(result.query, true);
  assert.equal(result.found, true);
  assert.equal(classifyCalls, 0);
  assert.match(requests.at(-1).options.body, /杉岩数据是一家对象存储公司/);
});

test("company lookup falls back to review drafts", () => {
  const record = findCompanyRecord({
    entries: [],
    drafts: [{
      id: "draft_1",
      title: "星辰天合",
      type: "公司",
      companyIntro: "星辰天合草稿介绍"
    }]
  }, "星辰天合");
  assert.equal(record.kind, "draft");
  assert.equal(record.item.id, "draft_1");
  assert.match(buildCompanyIntroReply(record.item), /待更新内容/);
});

test("company lookup supports full names, abbreviations and English aliases", () => {
  const state = {
    entries: [{
      id: "entry_xsky",
      title: "北京星辰天合科技股份有限公司",
      type: "公司",
      status: "已发布",
      summary: "简称 XSKY 星辰天合，官网：www.xsky.com",
      companyAliases: ["XSKY", "星辰天合", "www.xsky.com"],
      companyIntroData: {
        basicInfo: {
          "公司名称": "北京星辰天合科技股份有限公司（XSKY 星辰天合）",
          "官网 / 产品链接": "https://www.xsky.com"
        }
      },
      companyIntro: "英文缩写：XSKY。"
    }]
  };
  assert.equal(findCompanyRecord(state, "星辰天合").item.id, "entry_xsky");
  assert.equal(findCompanyRecord(state, "XSKY").item.id, "entry_xsky");
  assert.equal(findCompanyRecord(state, "www.xsky.com").item.id, "entry_xsky");
  assert.equal(findCompanyRecord(state, "CEO"), null);
  assert.equal(normalizeCompanyLookupName("北京星辰天合科技股份有限公司"), normalizeCompanyLookupName("星辰天合"));
  assert(companyAliasCandidates(state.entries[0]).some((item) => item.includes("XSKY")));
});
