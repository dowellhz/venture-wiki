const testEnv = {};
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createModelAnalysisService: createModelAnalysisServiceBase,

} = require("../ai/model-analysis-service.js");
const { createCompanyModelAnalysisCapabilities } = require("../company/public.js");

function createModelAnalysisService(options) {
  return createModelAnalysisServiceBase({ readRuntimeEnv: key => testEnv[key], ...options, createCompanyModelAnalysisCapabilities });
}

test("progressive company analysis asks model for structured CEO field", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  const previousProgressive = testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
  const previousGroups = testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = "1";
  testEnv.DEEPSEEK_PROGRESSIVE_GROUPS = "0";
  const previousFetch = global.fetch;
  const requests = [];
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const system = body.messages.find((message) => message.role === "system")?.content || "";
    const content = system.includes("只抽取公司基本信息")
      ? JSON.stringify({ basicInfo: { 公司名称: "潞晨科技", CEO: "尤洋" } })
      : JSON.stringify({ text: "" });
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content } }] })
    };
  };

  try {
    const service = createModelAnalysisService({
      getModelConfig: () => ({ baseUrl: "https://api.example.com", model: "deepseek-v4-pro" }),
      appendAuditEvent: async () => {},
      buildSystemPrompt: () => "system prompt",
      buildModelInput: async () => "尤洋是潞晨科技的创始人兼CEO。2021年7月，尤洋创立潞晨科技并担任CEO。",
      analyzeLocally: () => ({ title: "潞晨科技", type: "公司", summary: "", sections: {}, confidence: "0.1" }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const result = await service.analyzeMaterial({
      title: "潞晨科技.md",
      companyName: "潞晨科技",
      text: "尤洋是潞晨科技的创始人兼CEO。"
    });

    assert.equal(result.companyIntroData.basicInfo.CEO, "尤洋");
    assert.deepEqual(result.formattedSections["公司基本信息"], {
      kind: "basicInfoData",
      fields: {
        公司名称: "潞晨科技",
        CEO: "尤洋"
      }
    });
    assert.match(requests[0].messages.find((message) => message.role === "system").content, /CEO 字段只能写一个人的姓名/);
  } finally {
    global.fetch = previousFetch;
    if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
    else testEnv.DEEPSEEK_API_KEY = previousKey;
    if (previousProgressive === undefined) delete testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
    else testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = previousProgressive;
    if (previousGroups === undefined) delete testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
    else testEnv.DEEPSEEK_PROGRESSIVE_GROUPS = previousGroups;
  }
});

test("progressive company analysis groups field generation by default", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  const previousProgressive = testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
  const previousGroups = testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = "1";
  delete testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
  const previousFetch = global.fetch;
  const requests = [];
  const progressEvents = [];
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const system = body.messages.find((message) => message.role === "system")?.content || "";
    const user = body.messages.find((message) => message.role === "user")?.content || "";
    let content = "{}";
    if (system.includes("只抽取公司基本信息")) {
      content = JSON.stringify({ basicInfo: { 公司名称: "测试公司", CEO: "张三" } });
    } else if (user.includes("当前字段组：概览与定位")) {
      content = JSON.stringify({
        摘要: { text: "测试公司是一家企业服务公司。" },
        公司简介: { text: "测试公司提供知识库产品。" },
        投资领域: { text: "企业服务 / 知识管理" }
      });
    } else if (user.includes("当前字段组：团队与业务")) {
      content = JSON.stringify({
        CEO: {
          text: "张三为测试公司 CEO。",
          evidenceQuotes: ["张三为公司 CEO。"],
          semanticValidation: {
            supported: true,
            fieldAligned: true,
            usesConflictedFacts: false
          }
        },
        核心业务: { text: "公司核心业务为企业知识库与智能检索。" }
      });
    } else if (user.includes("当前字段组：壁垒与竞争")) {
      content = JSON.stringify({
        技术与产品壁垒: {
          text: "专有评测数据形成持续迭代闭环。",
          evidenceQuotes: ["专有评测数据形成持续迭代闭环。"],
          semanticValidation: { supported: true, fieldAligned: true }
        },
        竞争格局与差异化: {
          text: "直接竞品提供公有云服务，公司差异在私有化交付。",
          evidenceQuotes: ["直接竞品提供公有云服务，公司差异在私有化交付。"],
          semanticValidation: { supported: true, fieldAligned: true }
        }
      });
    }
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content } }] })
    };
  };

  try {
    const service = createModelAnalysisService({
      getModelConfig: () => ({ baseUrl: "https://api.example.com", model: "deepseek-v4-pro" }),
      appendAuditEvent: async () => {},
      buildSystemPrompt: () => "system prompt",
      buildModelInput: async () => "测试公司提供企业知识库产品。张三为公司 CEO。专有评测数据形成持续迭代闭环。直接竞品提供公有云服务，公司差异在私有化交付。",
      analyzeLocally: () => ({ title: "测试公司", type: "公司", summary: "", sections: {}, confidence: "0.1" }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const result = await service.analyzeMaterial({
      title: "测试公司.md",
      companyName: "测试公司",
      text: "测试公司提供企业知识库产品。张三为公司 CEO。专有评测数据形成持续迭代闭环。直接竞品提供公有云服务，公司差异在私有化交付。"
    }, {
      reportProgress: (event) => progressEvents.push(event)
    });

    assert.equal(result.summary, "测试公司是一家企业服务公司。");
    assert.equal(result.sections.公司简介, "测试公司提供知识库产品。");
    assert.equal(result.sections.CEO, "张三为测试公司 CEO。");
    assert.equal(result.sections.技术与产品壁垒, "专有评测数据形成持续迭代闭环。");
    assert.equal(result.sections.竞争格局与差异化, "直接竞品提供公有云服务，公司差异在私有化交付。");
    assert.equal(requests.filter((request) => {
      const user = request.messages.find((message) => message.role === "user")?.content || "";
      return user.includes("当前字段组：");
    }).length, 8);
    assert.equal(requests.some((request) => {
      const user = request.messages.find((message) => message.role === "user")?.content || "";
      return user.includes("当前字段：CEO");
    }), false);
    const overviewPendingIndex = progressEvents.findIndex((event) => event.stage === "field-update" && event.fieldKind === "group" && event.field === "概览与定位" && event.status === "pending");
    const overviewReadyIndex = progressEvents.findIndex((event) => event.stage === "field-update" && event.field === "公司简介" && event.after === "测试公司提供知识库产品。");
    const nextGroupIndex = progressEvents.findIndex((event) => event.stage === "field-update" && event.fieldKind === "group" && event.field === "团队与业务" && event.status === "pending");
    assert.ok(overviewPendingIndex >= 0);
    assert.ok(overviewReadyIndex > overviewPendingIndex);
    assert.ok(nextGroupIndex > overviewReadyIndex);
  } finally {
    global.fetch = previousFetch;
    if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
    else testEnv.DEEPSEEK_API_KEY = previousKey;
    if (previousProgressive === undefined) delete testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
    else testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = previousProgressive;
    if (previousGroups === undefined) delete testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
    else testEnv.DEEPSEEK_PROGRESSIVE_GROUPS = previousGroups;
  }
});
