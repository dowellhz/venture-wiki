const testEnv = {};
const test = require("node:test");
const assert = require("node:assert/strict");
const { createQaService } = require("../qa/qa-service.js");

test("entry scoped QA can use targeted state reader", async () => {
  let targetedReadCalled = false;
  const service = createQaService({
    readRuntimeEnv: key => testEnv[key],
    readQaState: async ({ entryId }) => {
      targetedReadCalled = true;
      assert.equal(entryId, "entry-a");
      return { entries: [], sources: [] };
    },
    getModelConfig: () => ({})
  });

  const result = await service.answerQuestion({ entryId: "entry-a", question: "公司情况？" });

  assert.equal(result.ok, true);
  assert.equal(targetedReadCalled, true);
});

test("QA records an actionable knowledge gap after an evidence-free answer", async () => {
  const gaps = [];
  const service = createQaService({
    readRuntimeEnv: key => testEnv[key],
    readQaState: async () => ({ entries: [], sources: [] }),
    getModelConfig: () => ({}),
    appendAuditEvent: async () => {},
    knowledgeGapService: {
      recordFromQaAudit: async (detail) => gaps.push(detail)
    }
  });

  const result = await service.answerQuestion({ entryId: "entry-a", question: "公司的 CEO 是谁？" });

  assert.equal(result.ok, true);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].entryId, "entry-a");
  assert.deepEqual(gaps[0].missingEvidence, ["董事或高管姓名", "职务或身份"]);
  assert.equal(gaps[0].contexts, 0);
});

test("QA fails explicitly when targeted reader is unavailable", async () => {
  const audits = [];
  const service = createQaService({
    readRuntimeEnv: key => testEnv[key],
    getModelConfig: () => ({}),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  const result = await service.answerQuestion({ question: "公司情况？" });

  assert.equal(result.ok, false);
  assert.match(result.error, /QA state reader unavailable/);
  assert.equal(audits.some((item) => item.type === "state.full_state_read_fallback"), false);
});

test("entry scoped QA only uses the selected entry and its saved sources", async () => {
  const service = createQaService({
    readRuntimeEnv: key => testEnv[key],
    readQaState: async () => ({
      entries: [
        {
          id: "entry-a",
          title: "星辰天合",
          type: "公司",
          status: "已发布",
          summary: "星辰天合是软件定义存储公司。",
          sections: { 本轮融资: "本轮融资 5000 万元。" },
          sourceIds: ["source-a"]
        },
        {
          id: "entry-b",
          title: "其他公司",
          type: "公司",
          status: "已发布",
          summary: "其他公司做教育业务。",
          sections: { 本轮融资: "融资 9 亿元。" },
          sourceIds: ["source-b"]
        }
      ],
      sources: [
        { id: "source-a", title: "XSKY memo.docx", parsedText: "投资条款：投后估值 27.5 亿。" },
        { id: "source-b", title: "Other memo.docx", parsedText: "无关内容。" }
      ]
    }),
    getModelConfig: () => ({}),
    appendAuditEvent: async () => {},
    normalizeCitations: (_items, contexts) => contexts.slice(0, 3).map((item, index) => ({
      id: `C${index + 1}`,
      title: item.entryTitle,
      sourceId: item.sourceId || "",
      sourceTitle: item.sourceTitle
    }))
  });

  const result = await service.answerQuestion({ entryId: "entry-a", question: "本轮融资和估值是什么？" });

  assert.equal(result.ok, true);
  assert.match(result.answer, /星辰天合/);
  assert.match(result.answer, /27\.5 亿|5000 万元/);
  assert.doesNotMatch(result.answer, /其他公司|9 亿元/);
});

test("QA falls back to direct model answer when local knowledge has no contexts", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  const service = createQaService({
    readRuntimeEnv: key => testEnv[key],
    readQaState: async () => ({ entries: [], sources: [] }),
    getModelConfig: () => ({ baseUrl: "https://api.deepseek.com", model: "deepseek-v4-pro" }),
    appendAuditEvent: async () => {},
    normalizeCitations: () => [],
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify({ answer: "这是模型兜底回答。" }) } }] })
    })
  });

  const result = await service.answerQuestion({ question: "如何理解 SaaS ARR？" });

  assert.equal(result.ok, true);
  assert.equal(result.engine, "model-fallback");
  assert.doesNotMatch(result.answer, /本地知识库没有检索到可用证据/);
  assert.match(result.answer, /模型兜底回答/);
  if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
  else testEnv.DEEPSEEK_API_KEY = previousKey;
});

test("assistant meta question bypasses wiki contexts and uses model fallback", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  let called = false;
  const service = createQaService({
    readRuntimeEnv: key => testEnv[key],
    readQaState: async () => ({
      entries: [{
        id: "entry-a",
        title: "诺亦腾机器人",
        type: "公司",
        status: "已发布",
        summary: "诺亦腾机器人是具身智能公司。",
        sections: { 公司介绍: "公司资料。" },
        sourceIds: []
      }],
      sources: []
    }),
    getModelConfig: () => ({ baseUrl: "https://api.deepseek.com", model: "deepseek-v4-pro" }),
    appendAuditEvent: async () => {},
    normalizeCitations: () => [],
    fetchImpl: async () => {
      called = true;
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({ answer: "我是企业 Wiki 问答助手。" }) } }] })
      };
    }
  });

  const result = await service.answerQuestion({ question: "你是什么模型？" });

  assert.equal(result.ok, true);
  assert.equal(result.engine, "model-fallback");
  assert.equal(called, true);
  assert.equal(result.citations.length, 0);
  assert.doesNotMatch(result.answer, /诺亦腾机器人/);
  if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
  else testEnv.DEEPSEEK_API_KEY = previousKey;
});

test("entry scoped QA searches selected entry sources by default", async () => {
  let searchPayload = null;
  const service = createQaService({
    readRuntimeEnv: key => testEnv[key],
    readQaState: async () => ({
      entries: [{
        id: "entry-a",
        title: "星辰天合",
        type: "公司",
        status: "已发布",
        summary: "星辰天合是存储公司。",
        sections: {},
        sourceIds: ["source-a"]
      }],
      sources: [{ id: "source-a", title: "星辰天合资料", parsedText: "条目正文。" }]
    }),
    getModelConfig: () => ({}),
    appendAuditEvent: async () => {},
    normalizeCitations: (_items, contexts) => contexts.slice(0, 1).map((item) => ({ id: "C1", title: item.entryTitle, sourceId: item.sourceId || "", sourceTitle: item.sourceTitle })),
    embeddingService: { embedTexts: async (texts) => {
      assert(texts.some((text) => /星辰天合/.test(text)));
      assert(texts.some((text) => /董事及高级管理层|董事及高級管理層/.test(text)));
      return texts.map(() => [0.1, 0.2, 0.3]);
    } },
    vectorStore: {
      isEnabled: () => true,
      search: async (payload) => {
        searchPayload = payload;
        return [{ id: "chunk-1", company_name: "其他来源公司", source_id: "source-z", source_title: "全库资料", trust_priority: "uploaded", content: "全库搜索命中的相关片段。", metadata: {} }];
      }
    }
  });

  const result = await service.answerQuestion({ entryId: "entry-a", question: "董事名单有哪些？" });

  assert.equal(result.ok, true);
  assert.equal(searchPayload.companyName, "");
  assert.deepEqual(searchPayload.sourceIds, ["source-a"]);
});

test("QA scans full source text with keyword retrieval beyond entry preview", async () => {
  const longPrefix = "无关内容".repeat(1200);
  const service = createQaService({
    readRuntimeEnv: key => testEnv[key],
    readQaState: async () => ({
      entries: [{
        id: "entry-a",
        title: "速达非",
        type: "公司",
        status: "已发布",
        summary: "速达非是跨境物流公司。",
        sections: {},
        sourceIds: ["source-a"]
      }],
      sources: [{
        id: "source-a",
        title: "速达非行业研究报告.pdf",
        parsedText: longPrefix + "\n主要客户包括跨境电商卖家、平台商家、品牌商、贸易商以及当地 B2B/B2C 客户。"
      }]
    }),
    getModelConfig: () => ({}),
    appendAuditEvent: async () => {},
    normalizeCitations: (_items, contexts) => contexts.slice(0, 1).map((item) => ({
      id: "C1",
      title: item.entryTitle,
      sourceId: item.sourceId || "",
      sourceTitle: item.sourceTitle
    }))
  });

  const result = await service.answerQuestion({ entryId: "entry-a", question: "公司的客户有哪些？" });

  assert.equal(result.ok, true);
  assert.match(result.answer, /跨境电商卖家|平台商家|品牌商/);
  assert.equal(result.citations[0].sourceId, "source-a");
});
