const testEnv = {};
const test = require("node:test");
const assert = require("node:assert/strict");
const { createQaService } = require("../qa/qa-service.js");

test("agentic query expansion feeds full vector search", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  const audits = [];
  let embeddedTexts = [];
  let fetchCalls = 0;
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
      sources: [{ id: "source-a", title: "招股说明书", parsedText: "资料正文。" }]
    }),
    getModelConfig: () => ({ baseUrl: "https://api.deepseek.com", model: "deepseek-chat" }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    normalizeCitations: (_items, contexts) => contexts.slice(0, 1).map((item) => ({ id: "C1", title: item.entryTitle, sourceId: item.sourceId || "", sourceTitle: item.sourceTitle })),
    embeddingService: { embedTexts: async (texts) => {
      embeddedTexts = texts;
      return texts.map(() => [0.1, 0.2, 0.3]);
    } },
    vectorStore: {
      isEnabled: () => true,
      search: async (payload) => {
        assert.equal(payload.companyName, "");
        assert.deepEqual(payload.sourceIds, ["source-a"]);
        return [{ id: "chunk-1", company_name: "星辰天合", source_id: "source-a", source_title: "招股说明书", trust_priority: "uploaded", content: "A轮融资的[编纂]前投资者名称为 Example Capital，首次投资日期为2015年12月9日。", metadata: {} }];
      }
    },
    fetchImpl: async (_url, _options = {}) => {
      fetchCalls += 1;
      const content = fetchCalls === 1
        ? JSON.stringify({ status: "search", queries: ["星辰天合 招股说明书 [编纂]前投资者名称 首次投资日期 A轮融资"], answer: "", citations: [] })
        : JSON.stringify({ status: "enough", queries: [], answer: "星辰天合最早投资人为 Example Capital。[C1]", citations: [{ id: "C1" }] });
      return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) };
    }
  });

  const result = await service.answerQuestion({ entryId: "entry-a", question: "最早的投资人是谁？", deepSearch: true });

  assert.equal(result.ok, true);
  assert.match(result.answer, /Example Capital/);
  assert(embeddedTexts.some((text) => /编纂|編纂|首次投资日期|首次投資日期/.test(text)));
  assert(audits.some((item) => item.type === "qa.agentic.query_expansion"));

  if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
  else testEnv.DEEPSEEK_API_KEY = previousKey;
});

test("QA records evaluation and observability after reranked contexts", async () => {
  const traces = [];
  const service = createQaService({
    readRuntimeEnv: key => testEnv[key],
    readQaState: async () => ({
      entries: [{
        id: "entry-a",
        title: "测试公司",
        type: "公司",
        status: "已发布",
        summary: "测试公司提供数据平台。",
        sections: { 核心业务: "测试公司核心业务是数据平台。" },
        sourceIds: ["source-a"]
      }],
      sources: [{ id: "source-a", title: "测试资料", parsedText: "测试公司核心业务是数据平台。" }]
    }),
    getModelConfig: () => ({}),
    appendAuditEvent: async () => {},
    normalizeCitations: (_items, contexts) => contexts.slice(0, 1).map((item) => ({
      id: "C1",
      title: item.entryTitle,
      sourceId: item.sourceId || "",
      sourceTitle: item.sourceTitle
    })),
    rerankerService: {
      rerank: async ({ items, limit }) => items.slice().reverse().slice(0, limit)
    },
    ragEvaluationService: {
      evaluateQa: async () => ({ scores: { faithfulness: 1 } })
    },
    observabilityService: {
      recordQaTrace: async (payload) => traces.push(payload)
    }
  });

  const result = await service.answerQuestion({ entryId: "entry-a", question: "核心业务是什么？" });

  assert.equal(result.ok, true);
  assert.deepEqual(result.evaluation, { scores: { faithfulness: 1 } });
  assert.equal(traces.length, 1);
  assert.equal(traces[0].evaluation.scores.faithfulness, 1);
});

test("agentic QA can reformulate search before final answer", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  const previousRounds = testEnv.QA_AGENTIC_MAX_ROUNDS;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  testEnv.QA_AGENTIC_MAX_ROUNDS = "2";
  const calls = [];
  const audits = [];
  const service = createQaService({
    readRuntimeEnv: key => testEnv[key],
    readQaState: async () => ({
      entries: [{
        id: "entry-a",
        title: "测试公司",
        type: "公司",
        status: "已发布",
        summary: "测试公司提供机器人产品。",
        sections: { CEO: "王某，清华大学毕业，曾任机器人实验室研究员。" },
        sourceIds: ["source-a"]
      }],
      sources: [{ id: "source-a", title: "测试资料", parsedText: "CEO 王某，清华大学毕业，曾任机器人实验室研究员。" }]
    }),
    getModelConfig: () => ({ baseUrl: "https://api.deepseek.com", model: "deepseek-chat" }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    normalizeCitations: (_items, contexts) => contexts.slice(0, 1).map((item) => ({
      id: "C1",
      title: item.entryTitle,
      sourceId: item.sourceId || "",
      sourceTitle: item.sourceTitle
    })),
    fetchImpl: async (url, options = {}) => {
      calls.push({ url, body: JSON.parse(options.body) });
      const content = calls.length === 1
        ? JSON.stringify({ status: "search", queries: ["测试公司 CEO 教育背景 履历"], answer: "", citations: [] })
        : JSON.stringify({ status: "enough", queries: [], answer: "测试公司 CEO 是王某，清华大学毕业，曾任机器人实验室研究员。[C1]", citations: [{ id: "C1" }] });
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content } }] })
      };
    }
  });

  const result = await service.answerQuestion({ entryId: "entry-a", question: "CEO 背景是什么？", deepSearch: true });

  assert.equal(result.ok, true);
  assert.equal(result.engine, "agentic-deepseek");
  assert.match(result.answer, /清华大学/);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://api.deepseek.com/chat/completions");
  assert.match(calls[0].body.messages[0].content, /Agentic RAG/);
  assert.equal(audits.at(-1).type, "qa.agentic.success");

  if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
  else testEnv.DEEPSEEK_API_KEY = previousKey;
  if (previousRounds === undefined) delete testEnv.QA_AGENTIC_MAX_ROUNDS;
  else testEnv.QA_AGENTIC_MAX_ROUNDS = previousRounds;
});

test("agentic QA includes recent conversation history", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  let requestBody = null;
  const service = createQaService({
    readRuntimeEnv: key => testEnv[key],
    readQaState: async () => ({
      entries: [{ id: "entry-a", title: "星辰天合", type: "公司", status: "已发布", summary: "星辰天合是存储公司。", sections: { 股东: "股东包括胥昕。" }, sourceIds: ["source-a"] }],
      sources: [{ id: "source-a", title: "资料", parsedText: "星辰天合股东包括胥昕。" }]
    }),
    getModelConfig: () => ({ baseUrl: "https://api.deepseek.com", model: "deepseek-chat" }),
    appendAuditEvent: async () => {},
    normalizeCitations: () => [{ id: "C1" }],
    fetchImpl: async (_url, options = {}) => {
      requestBody = JSON.parse(options.body);
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ status: "enough", answer: "胥昕。[C1]", citations: [{ id: "C1" }] }) } }] }) };
    }
  });

  const result = await service.answerQuestion({
    entryId: "entry-a",
    question: "他持股多少？",
    deepSearch: true,
    conversationHistory: [
      { role: "user", text: "列出星辰天合的股东" },
      { role: "assistant", text: "股东包括胥昕。" }
    ]
  });

  assert.equal(result.ok, true);
  const userPrompt = requestBody.messages[1].content;
  assert.match(userPrompt, /最近对话历史/);
  assert.match(userPrompt, /列出星辰天合的股东/);
  assert.match(requestBody.messages[0].content, /不能把历史里的内容当成事实来源/);
  if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
  else testEnv.DEEPSEEK_API_KEY = previousKey;
});
