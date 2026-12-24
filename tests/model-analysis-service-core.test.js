const testEnv = {};
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createModelAnalysisService: createModelAnalysisServiceBase,
  buildModelInputWithTimeout,

} = require("../ai/model-analysis-service.js");
const {
  createCompanyModelAnalysisCapabilities,
  isTransactionTermsCompanyIntro
} = require("../company/public.js");

function createModelAnalysisService(options) {
  return createModelAnalysisServiceBase({ readRuntimeEnv: key => testEnv[key], ...options, createCompanyModelAnalysisCapabilities });
}

test("buildModelInputWithTimeout aborts slow RAG work while preserving source fallback", async () => {
  const previousTimeout = testEnv.RAG_MODEL_INPUT_TIMEOUT_MS;
  testEnv.RAG_MODEL_INPUT_TIMEOUT_MS = "5";
  const audits = [];
  const progress = [];
  let aborted = false;
  try {
    const result = await buildModelInputWithTimeout({
      title: "杉岩数据 重新生成",
      companyName: "杉岩数据",
      text: "杉岩数据是一家企业级存储服务商。"
    }, {
      reportProgress: (event) => progress.push(event)
    }, {
      readRuntimeEnv: key => testEnv[key],
      buildModelInput: async (_material, context) => {
        context.signal?.addEventListener?.("abort", () => { aborted = true; });
        await new Promise(() => {});
      },
      appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
      normalizeInput: (text) => text
    });

    assert.equal(result, "杉岩数据是一家企业级存储服务商。");
    assert.equal(aborted, true);
    assert.equal(audits[0].type, "rag.model_input.fallback");
    assert.equal(progress[0].stage, "rag-fallback");
  } finally {
    if (previousTimeout === undefined) delete testEnv.RAG_MODEL_INPUT_TIMEOUT_MS;
    else testEnv.RAG_MODEL_INPUT_TIMEOUT_MS = previousTimeout;
  }
});

test("model analysis request includes layout polishing instruction", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  let requestBody = null;
  const previousFetch = global.fetch;
  global.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              title: "测试公司",
              type: "公司",
              summary: "测试公司是一家企业服务公司。",
              companyIntro: "测试公司是一家企业服务公司。\n\n公司提供知识管理产品。",
              sections: { 公司简介: "测试公司是一家企业服务公司。" },
              confidence: "0.8"
            })
          }
        }]
      })
    };
  };

  try {
    const service = createModelAnalysisService({
      getModelConfig: () => ({ baseUrl: "https://api.example.com", model: "deepseek-chat" }),
      appendAuditEvent: async () => {},
      buildSystemPrompt: () => "system prompt",
      buildModelInput: async () => "测试资料正文",
      analyzeLocally: () => ({ title: "测试公司", type: "公司", sections: {}, confidence: "0.1" }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    await service.analyzeMaterial({ title: "测试资料.md", companyName: "测试公司", text: "测试资料正文" });
    const userMessage = requestBody.messages.find((message) => message.role === "user").content;
    assert.match(userMessage, /整理要求/);
    assert.match(userMessage, /自然分段/);
    assert.match(userMessage, /可直接进入审核的成稿/);
    assert.match(userMessage, /不得新增来源中没有的事实/);
  } finally {
    global.fetch = previousFetch;
    if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
    else testEnv.DEEPSEEK_API_KEY = previousKey;
  }
});

test("model analysis rejects transaction terms company intro and keeps fallback intro", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  const previousFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      choices: [{
        message: {
          content: JSON.stringify({
            title: "川土微",
            type: "公司",
            summary: "川土微是一家模拟芯片公司。",
            companyIntro: "受让 pre-A轮 老股 715.3w RMB，投后估值27.25亿RMB。## [Key Terms] 主要条款：反稀释、优先认购权、老股权利。",
            sections: { 公司简介: "川土微是一家模拟芯片公司。" },
            confidence: "0.8"
          })
        }
      }]
    })
  });

  try {
    const service = createModelAnalysisService({
      getModelConfig: () => ({ baseUrl: "https://api.example.com", model: "deepseek-chat" }),
      appendAuditEvent: async () => {},
      buildSystemPrompt: () => "system prompt",
      buildModelInput: async () => "川土微资料正文",
      analyzeLocally: () => ({
        title: "川土微",
        type: "公司",
        summary: "川土微是一家模拟芯片公司。",
        companyIntro: "1. 一句话简介\n川土微是一家专注高端模拟芯片研发设计与销售的公司。",
        sections: {},
        confidence: "0.1"
      }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const result = await service.analyzeMaterial({ title: "川土微.pdf", companyName: "川土微", text: "川土微资料正文" });
    assert.match(result.companyIntro, /^1\. 一句话简介/);
    assert.doesNotMatch(result.companyIntro, /受让|Key Terms|反稀释|优先认购权/);
    assert.equal(isTransactionTermsCompanyIntro("受让 pre-A轮 老股 715.3w RMB。Key Terms 主要条款：反稀释、优先认购权。"), true);
  } finally {
    global.fetch = previousFetch;
    if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
    else testEnv.DEEPSEEK_API_KEY = previousKey;
  }
});

test("model analysis extracts CEO names for person ingest from company prose", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  const previousFetch = global.fetch;
  const requests = [];
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    return {
      ok: true,
      json: async () => ({
        usage: { total_tokens: 12 },
        choices: [{ message: { content: JSON.stringify({ people: [{ name: "孙天祥", role: "创始人兼 CEO", evidence: "孙天祥现任Analemma创始人兼首席执行官。" }] }) } }]
      })
    };
  };

  try {
    const service = createModelAnalysisService({
      getModelConfig: () => ({ baseUrl: "https://api.example.com", model: "deepseek-v4-pro" }),
      appendAuditEvent: async () => {},
      buildSystemPrompt: () => "system prompt",
      buildModelInput: async () => "",
      analyzeLocally: () => ({}),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const names = await service.extractCompanyCeoNames({
      id: "company_1",
      title: "Analemma",
      companyIntroData: { basicInfo: { CEO: "孙天祥，复旦大学自然语言处理博士，现任Analemma创始人兼首席执行官。" } },
      sections: { CEO: "孙天祥，复旦大学自然语言处理博士，现任Analemma创始人兼首席执行官。" }
    });

    assert.deepEqual(names, ["孙天祥"]);
    const system = requests[0].messages.find((message) => message.role === "system")?.content || "";
    assert.match(system, /name 只能是人名/);
    assert.match(system, /如果资料只给出一整段履历，要理解句子后只抽取人名/);
  } finally {
    global.fetch = previousFetch;
    if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
    else testEnv.DEEPSEEK_API_KEY = previousKey;
  }
});
