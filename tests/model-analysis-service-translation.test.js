const testEnv = {};
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createModelAnalysisService: createModelAnalysisServiceBase,
  detectLanguageProfile,
  shouldTranslateToChinese,
  shouldTranslateGeneratedCompanyText
} = require("../ai/model-analysis-service.js");
const { createCompanyModelAnalysisCapabilities } = require("../company/public.js");

function createModelAnalysisService(options) {
  return createModelAnalysisServiceBase({ readRuntimeEnv: key => testEnv[key], ...options, createCompanyModelAnalysisCapabilities });
}

test("model analysis translates English source text before field extraction", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  const previousProgressive = testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
  const previousGroups = testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = "1";
  testEnv.DEEPSEEK_PROGRESSIVE_GROUPS = "0";
  const previousFetch = global.fetch;
  const requests = [];
  const englishText = [
    "Recce Pharmaceuticals is a biotechnology company developing a new class of synthetic anti-infectives with broad-spectrum activity.",
    "James Graham is the Chief Executive Officer of Recce Pharmaceuticals.",
    "Its lead candidate RECCE 327 is an intravenous and topical therapy for serious bacterial infections.",
    "The company is conducting Phase III trials for diabetic foot infections in Indonesia and Australia."
  ].join(" ").repeat(20);
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const system = body.messages.find((message) => message.role === "system")?.content || "";
    const user = body.messages.find((message) => message.role === "user")?.content || "";
    let content = "{}";
    if (system.includes("资料翻译器")) {
      content = JSON.stringify({
        sourceLanguage: "english",
        translatedText: "Recce Pharmaceuticals是一家生物技术公司，开发新型合成抗感染药物。James Graham是Recce Pharmaceuticals的首席执行官。RECCE 327用于严重细菌感染。公司正在印尼和澳大利亚开展糖尿病足感染III期临床试验。"
      });
    } else if (system.includes("只抽取公司基本信息")) {
      content = JSON.stringify({ basicInfo: { 公司名称: "Recce", CEO: "James Graham" } });
    } else if (user.includes("当前字段：摘要")) {
      content = JSON.stringify({ text: "Recce是一家开发新型合成抗感染药物的生物技术公司。" });
    } else if (user.includes("当前字段：核心业务")) {
      content = JSON.stringify({ text: "公司核心业务为开发RECCE 327等合成抗感染药物，用于严重细菌感染治疗。" });
    } else {
      content = JSON.stringify({ text: "" });
    }
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content } }], usage: { total_tokens: 10 } })
    };
  };

  try {
    const service = createModelAnalysisService({
      getModelConfig: () => ({ baseUrl: "https://api.example.com", model: "deepseek-v4-pro" }),
      appendAuditEvent: async () => {},
      buildSystemPrompt: () => "system prompt",
      buildModelInput: async () => englishText,
      analyzeLocally: () => ({ title: "Recce", type: "公司", summary: "", sections: {}, confidence: "0.1" }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const result = await service.analyzeMaterial({ title: "Recce.md", companyName: "Recce", text: englishText });

    assert.equal(requests[0].messages[0].content.includes("资料翻译器"), true);
    const summaryRequest = requests.find((request) => {
      const user = request.messages.find((message) => message.role === "user")?.content || "";
      return user.includes("当前字段：摘要");
    });
    const summaryUser = summaryRequest.messages.find((message) => message.role === "user").content;
    const summarySystem = summaryRequest.messages.find((message) => message.role === "system").content;
    assert.match(summaryUser, /已清洗资料正文：\nRecce Pharmaceuticals是一家生物技术公司/);
    assert.doesNotMatch(summaryUser, /developing a new class of synthetic/);
    assert.match(summarySystem, /不得复制“公司名称、融资日期、融资轮次、融资金额/);
    assert.match(summarySystem, /不得照抄带“\.\.\.”或“…”的搜索摘要/);
    const ceoRequest = requests.find((request) => {
      const user = request.messages.find((message) => message.role === "user")?.content || "";
      return user.includes("当前字段：CEO");
    });
    const ceoSystem = ceoRequest.messages.find((message) => message.role === "system").content;
    assert.match(ceoSystem, /没有明确人名证据时返回空字符串/);
    assert.equal(result.summary, "Recce是一家开发新型合成抗感染药物的生物技术公司。");
    assert.equal(result.companyIntroData.basicInfo.CEO, "James Graham");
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

test("language detection only translates English-dominant sources", () => {
  const english = detectLanguageProfile("Recce Pharmaceuticals develops synthetic anti-infectives. ".repeat(30));
  const chinese = detectLanguageProfile("Recce是一家开发新型合成抗感染药物的生物技术公司。".repeat(30));

  assert.equal(shouldTranslateToChinese(english), true);
  assert.equal(shouldTranslateToChinese(chinese), false);
  assert.equal(shouldTranslateGeneratedCompanyText("Recce Pharmaceuticals is a drug development and commercialization company. It generates revenue through antibiotic drug sales."), true);
  assert.equal(shouldTranslateGeneratedCompanyText("Recce Pharmaceuticals是一家药物开发和商业化公司。"), false);
});

test("model analysis translates English field output before applying company sections", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  const previousProgressive = testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
  const previousGroups = testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
  const previousMinChars = testEnv.DEEPSEEK_FIELD_TRANSLATION_MIN_ENGLISH_CHARS;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = "1";
  testEnv.DEEPSEEK_PROGRESSIVE_GROUPS = "0";
  testEnv.DEEPSEEK_FIELD_TRANSLATION_MIN_ENGLISH_CHARS = "20";
  const previousFetch = global.fetch;
  const requests = [];
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const system = body.messages.find((message) => message.role === "system")?.content || "";
    const user = body.messages.find((message) => message.role === "user")?.content || "";
    let content = "{}";
    if (system.includes("只抽取公司基本信息")) {
      content = JSON.stringify({ basicInfo: { 公司名称: "Recce", CEO: "James Graham" } });
    } else if (system.includes("字段中文化编辑")) {
      content = JSON.stringify({ text: "Recce Pharmaceuticals是一家药物开发和商业化公司，主要通过抗生素药物销售形成收入。" });
    } else if (user.includes("当前字段：摘要")) {
      content = JSON.stringify({ text: "Recce是一家开发合成抗感染药物的生物技术公司。" });
    } else if (user.includes("当前字段：商业模式")) {
      content = JSON.stringify({ text: "Recce Pharmaceuticals is a drug development and commercialization company. It generates revenue primarily through the sale of antibiotic drugs." });
    } else {
      content = JSON.stringify({ text: "" });
    }
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content } }], usage: { total_tokens: 10 } })
    };
  };

  try {
    const service = createModelAnalysisService({
      getModelConfig: () => ({ baseUrl: "https://api.example.com", model: "deepseek-v4-pro" }),
      appendAuditEvent: async () => {},
      buildSystemPrompt: () => "system prompt",
      buildModelInput: async () => "Recce Pharmaceuticals是一家生物技术公司。".repeat(20),
      analyzeLocally: () => ({ title: "Recce", type: "公司", summary: "", sections: {}, confidence: "0.1" }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const result = await service.analyzeMaterial({ title: "Recce.md", companyName: "Recce", text: "Recce Pharmaceuticals是一家生物技术公司。" });

    assert.equal(requests.some((request) => (request.messages[0]?.content || "").includes("字段中文化编辑")), true);
    assert.equal(result.sections.商业模式, "Recce Pharmaceuticals是一家药物开发和商业化公司，主要通过抗生素药物销售形成收入。");
  } finally {
    global.fetch = previousFetch;
    if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
    else testEnv.DEEPSEEK_API_KEY = previousKey;
    if (previousProgressive === undefined) delete testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
    else testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = previousProgressive;
    if (previousGroups === undefined) delete testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
    else testEnv.DEEPSEEK_PROGRESSIVE_GROUPS = previousGroups;
    if (previousMinChars === undefined) delete testEnv.DEEPSEEK_FIELD_TRANSLATION_MIN_ENGLISH_CHARS;
    else testEnv.DEEPSEEK_FIELD_TRANSLATION_MIN_ENGLISH_CHARS = previousMinChars;
  }
});
