const { testEnv } = require("./helpers/env.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createModelAnalysisService: createRawModelAnalysisService,
  isTransactionTermsCompanyIntro
} = require("../us-company/profile-ai-service.js");

function createModelAnalysisService(options = {}) {
  return createRawModelAnalysisService({
    readRuntimeEnv: (name) => testEnv[name],
    fetchImpl: (...args) => global.fetch(...args),
    ...options
  });
}

function createNonProgressiveService({ auditEvents = [], buildModelInput = async () => "模型输入", isAbortError = () => false } = {}) {
  return createModelAnalysisService({
    getModelConfig: () => ({ baseUrl: "https://api.example.com", model: "model", apiKey: "key" }),
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    buildSystemPrompt: () => "system prompt",
    buildModelInput,
    analyzeLocally: (material) => ({ title: material.title || "", type: "公司", summary: "本地摘要", companyIntro: "本地介绍", sections: { CEO: "本地 CEO" }, formattedSections: {}, confidence: "0.2" }),
    normalizeResult: (result) => result,
    normalizeType: (type) => type === "company" ? "公司" : type,
    isAbortError,
    signalWithTimeout: () => ({ signal: undefined, clear() {} })
  });
}

async function withProgressiveDisabled(action) {
  const previous = testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
  testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = "0";
  try { return await action(); } finally {
    if (previous === undefined) delete testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
    else testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = previous;
  }
}

test("US profile analysis emits section trace when debug switch is enabled", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  const previousProgressive = testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
  const previousGroups = testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
  const previousTrace = testEnv.WIKI_INGEST_SECTION_TRACE;
  const previousTraceTitle = testEnv.WIKI_INGEST_SECTION_TRACE_TITLE;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = "1";
  testEnv.DEEPSEEK_PROGRESSIVE_GROUPS = "0";
  testEnv.WIKI_INGEST_SECTION_TRACE = "1";
  testEnv.WIKI_INGEST_SECTION_TRACE_TITLE = "Acme AI";
  const previousFetch = global.fetch;
  const auditEvents = [];
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    const system = body.messages.find((message) => message.role === "system")?.content || "";
    const user = body.messages.find((message) => message.role === "user")?.content || "";
    const field = user.match(/当前字段：([^\n]+)/)?.[1] || "";
    const content = system.includes("只抽取公司基本信息")
      ? JSON.stringify({ basicInfo: { 公司名称: "Acme AI", CEO: "Jane Doe" } })
      : JSON.stringify({ text: field === "CEO" ? "Jane Doe，Acme AI CEO。" : "" });
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content } }] })
    };
  };

  try {
    const service = createModelAnalysisService({
      getModelConfig: () => ({ baseUrl: "https://api.example.com", model: "deepseek-v4-pro" }),
      appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
      buildSystemPrompt: () => "system prompt",
      buildModelInput: async () => "RAG source text",
      analyzeLocally: () => ({ title: "Acme AI", type: "公司", summary: "", sections: {}, confidence: "0.1" }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    await service.analyzeMaterial({
      title: "Acme AI",
      companyName: "Acme AI",
      text: "Acme AI CEO is Jane Doe."
    });

    const sectionTrace = auditEvents.filter((event) => event.type === "us_company.section_trace");
    assert(sectionTrace.length >= 2);
    assert.equal(sectionTrace.some((event) => event.detail.stage === "basic-info-generated"), true);
    assert.equal(sectionTrace.some((event) => event.detail.stage === "progressive-final"), true);
    const finalTrace = sectionTrace.find((event) => event.detail.stage === "progressive-final");
    assert.equal(finalTrace.detail.sections.CEO.length > 0, true);
    assert.equal(Object.keys(finalTrace.detail.sections).includes("经营进展"), true);
  } finally {
    global.fetch = previousFetch;
    if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
    else testEnv.DEEPSEEK_API_KEY = previousKey;
    if (previousProgressive === undefined) delete testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
    else testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = previousProgressive;
    if (previousGroups === undefined) delete testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
    else testEnv.DEEPSEEK_PROGRESSIVE_GROUPS = previousGroups;
    if (previousTrace === undefined) delete testEnv.WIKI_INGEST_SECTION_TRACE;
    else testEnv.WIKI_INGEST_SECTION_TRACE = previousTrace;
    if (previousTraceTitle === undefined) delete testEnv.WIKI_INGEST_SECTION_TRACE_TITLE;
    else testEnv.WIKI_INGEST_SECTION_TRACE_TITLE = previousTraceTitle;
  }
});

test("US profile analysis injects company risk evidence without treating verification issues as risks", async () => {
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
    const user = body.messages.find((message) => message.role === "user")?.content || "";
    const field = user.match(/当前字段：([^\n]+)/)?.[1] || "";
    const content = system.includes("只抽取公司基本信息")
      ? JSON.stringify({ basicInfo: { 公司名称: "Acme AI" } })
      : JSON.stringify({
        text: field === "风险与问题"
          ? "公开资料显示，公司面临 customer concentration 和 platform dependency 风险。"
          : ""
      });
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
      buildModelInput: async () => "RAG source text",
      analyzeLocally: () => ({ title: "Acme AI", type: "公司", summary: "", sections: {}, confidence: "0.1" }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const result = await service.analyzeMaterial({
      title: "Acme AI",
      companyName: "Acme AI",
      text: [
        "The startup faces customer concentration risk as two enterprise clients account for most revenue.",
        "Analysts also cited platform dependency as a challenge for its business model.",
        "The candidate website is not verified."
      ].join("\n")
    });

    assert.match(result.sections.风险与问题, /customer concentration|platform dependency/);
    const riskRequest = requests.find((request) => {
      const user = request.messages.find((message) => message.role === "user")?.content || "";
      return user.includes("当前字段：风险与问题");
    });
    const riskUser = riskRequest.messages.find((message) => message.role === "user").content;
    assert.match(riskUser, /字段强证据片段/);
    assert.match(riskUser, /customer concentration risk/);
    assert.match(riskUser, /platform dependency/);
    assert.match(riskUser, /资料质量问题不得写入本字段/);
    assert.match(riskUser, /US雷达核验问题/);
    assert.match(riskUser, /归纳成 2-4 个风险点/);
    assert.match(riskUser, /不要复述整段新闻经过/);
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

test("US profile analysis injects operating progress evidence for company progress field", async () => {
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
    const user = body.messages.find((message) => message.role === "user")?.content || "";
    const field = user.match(/当前字段：([^\n]+)/)?.[1] || "";
    const content = system.includes("只抽取公司基本信息")
      ? JSON.stringify({ basicInfo: { 公司名称: "Acme AI" } })
      : JSON.stringify({
        text: field === "经营进展"
          ? "公司发布企业平台并扩大客户合作。"
          : ""
      });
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
      buildModelInput: async () => "RAG source text",
      analyzeLocally: () => ({ title: "Acme AI", type: "公司", summary: "", sections: {}, confidence: "0.1" }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const result = await service.analyzeMaterial({
      title: "Acme AI",
      companyName: "Acme AI",
      text: [
        "Acme AI released its enterprise platform for workflow automation.",
        "The company expanded customer partnerships across AWS and Google Cloud.",
        "Customer adoption grew after the product rollout."
      ].join("\n")
    });

    assert.match(result.sections.经营进展, /企业平台|客户合作/);
    const progressRequest = requests.find((request) => {
      const user = request.messages.find((message) => message.role === "user")?.content || "";
      return user.includes("当前字段：经营进展");
    });
    const progressUser = progressRequest.messages.find((message) => message.role === "user").content;
    assert.match(progressUser, /字段强证据片段/);
    assert.match(progressUser, /released its enterprise platform/);
    assert.match(progressUser, /customer partnerships/);
    assert.match(progressUser, /不得写成“A（约B）”/);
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

test("US profile analysis keeps basic info, financing, operating progress, and financial structures aligned", async () => {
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
    const user = body.messages.find((message) => message.role === "user")?.content || "";
    const field = user.match(/当前字段：([^\n]+)/)?.[1] || "";
    let content = "{}";
    if (system.includes("只抽取公司基本信息")) {
      content = JSON.stringify({
        basicInfo: {
          公司名称: "Acme AI",
          CEO: "Jane Doe",
          成立时间: "2024年",
          总部地址: "San Francisco",
          所属行业: "AI software",
          公司阶段: "Seed",
          "官网 / 产品链接": "https://acme.ai"
        }
      });
    } else if (field === "本轮融资") {
      content = JSON.stringify({
        text: "",
        formatted: {
          kind: "financingData",
          section: "本轮融资",
          events: [{
            type: "financing_round",
            date: "2026年6月",
            round: "种子轮",
            amount: "$12M",
            investors: "Example Ventures",
            valuation: "",
            useOfFunds: "product development"
          }]
        }
      });
    } else if (field === "融资历史") {
      content = JSON.stringify({
        text: "",
        formatted: {
          kind: "financingData",
          section: "融资历史",
          events: [{
            type: "financing_round",
            date: "2026年6月",
            round: "种子轮",
            amount: "$12M",
            investors: "Example Ventures",
            valuation: ""
          }]
        }
      });
    } else if (field === "财务与经营数据") {
      content = JSON.stringify({
        text: "Revenue | actual revenue | target revenue | customer count",
        formatted: {
          kind: "financialData",
          tables: [{
            title: "收入情况",
            tableType: "income_statement",
            headers: ["指标", "2025年", "2026年"],
            rows: [
              ["收入（实际）", "$2M", "-"],
              ["收入（目标/预测）", "-", "$8M"]
            ],
            notes: ["2026年为目标/预测收入。"]
          }, {
            title: "经营指标",
            tableType: "operating_metrics",
            headers: ["指标", "截至2026年6月"],
            rows: [["客户数", "25家"]]
          }]
        }
      });
    } else if (field === "经营进展") {
      content = JSON.stringify({ text: "公司已推出企业 AI 工作流产品，并开始服务付费客户。经营指标只以自然语言概述，不输出表格。" });
    } else {
      content = JSON.stringify({ text: "" });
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
      buildModelInput: async () => "RAG 摘要正文",
      analyzeLocally: () => ({ title: "Acme AI", type: "公司", summary: "", sections: {}, confidence: "0.1" }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const result = await service.analyzeMaterial({
      title: "Acme AI",
      companyName: "Acme AI",
      text: "Acme AI 2025年实际收入为$2M，2026年目标收入为$8M，客户数25家，完成Seed融资$12M。"
    });

    assert.equal(result.companyIntroData.basicInfo.CEO, "Jane Doe");
    assert.equal(result.formattedSections["公司基本信息"].kind, "basicInfoData");
    assert.equal(result.formattedSections["本轮融资"].rounds[0].amount, "$12M");
    assert.equal(result.formattedSections["融资历史"].rounds[0].round, "种子轮");
    assert.equal(result.formattedSections["财务与经营数据"].tables.length, 2);
    assert.match(result.sections["财务与经营数据"], /收入（实际）/);
    assert.match(result.sections["财务与经营数据"], /\n\n经营指标\n\| 指标 \| 截至2026年6月 \|/);
    assert.match(result.sections["经营进展"], /自然语言概述/);

    const financialRequest = requests.find((request) => {
      const user = request.messages.find((message) => message.role === "user")?.content || "";
      return user.includes("当前字段：财务与经营数据");
    });
    const financialUser = financialRequest.messages.find((message) => message.role === "user").content;
    assert.match(financialUser, /实际确认收入/);
    assert.match(financialUser, /目标\/预测收入/);
    assert.match(financialUser, /合同额\/订单额/);
    assert.match(financialUser, /经营指标/);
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

test("US profile non-progressive analysis merges valid model output and protects transaction-term intro", async () => {
  const previousFetch = global.fetch;
  const auditEvents = [];
  let call = 0;
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.temperature, 0.1);
    const companyIntro = call++ === 0 ? "模型公司介绍" : "主要条款：优先清算权、反稀释及回购权安排";
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
      type: "company", summary: "模型摘要", companyIntro, sections: { CEO: "Alice" }, formattedSections: { CEO: { kind: "text" } }, confidence: "0.9"
    }) } }], usage: { prompt_tokens: 1 } }) };
  };
  try {
    await withProgressiveDisabled(async () => {
      const service = createNonProgressiveService({ auditEvents });
      const first = await service.analyzeMaterial({ title: "Acme", companyName: "", text: "中文公司资料" }, { reportProgress() {} });
      assert.equal(first.summary, "模型摘要");
      assert.equal(first.companyIntro, "模型公司介绍");
      assert.equal(first.engine, "deepseek");
      const second = await service.analyzeMaterial({ title: "Acme", text: "另一份中文资料" });
      assert.equal(second.companyIntro, "本地介绍");
      assert.equal(auditEvents.some(({ type }) => type === "model.deepseek.success"), true);
    });
  } finally {
    global.fetch = previousFetch;
  }
});

test("US profile non-progressive analysis skips unusable input, falls back and propagates abort", async () => {
  const previousFetch = global.fetch;
  try {
    const noKey = createModelAnalysisService({
      getModelConfig: () => ({ requiresApiKey: true }), appendAuditEvent: async () => {},
      buildSystemPrompt: () => "", buildModelInput: async () => "", analyzeLocally: () => ({ engine: "local" }),
      normalizeResult: (value) => value, normalizeType: (value) => value, isAbortError: () => false,
      signalWithTimeout: () => ({ clear() {} })
    });
    assert.equal((await noKey.analyzeMaterial({ text: "资料" })).engine, "local");
    assert.equal((await noKey.analyzeMaterial({ text: "" })).engine, "local");

    await withProgressiveDisabled(async () => {
      const audits = [];
      global.fetch = async () => ({ ok: false, status: 503 });
      const service = createNonProgressiveService({ auditEvents: audits });
      assert.equal((await service.analyzeMaterial({ title: "Acme", text: "中文资料" })).summary, "本地摘要");
      assert.equal(audits.some(({ type }) => type === "model.deepseek.fallback"), true);

      const abort = Object.assign(new Error("stop"), { name: "AbortError" });
      global.fetch = async () => { throw abort; };
      const aborting = createNonProgressiveService({ isAbortError: (error) => error === abort });
      await assert.rejects(aborting.analyzeMaterial({ title: "Acme", text: "中文资料" }, { signal: { aborted: true } }), (error) => error === abort);
    });
  } finally {
    global.fetch = previousFetch;
  }
});

test("US profile transaction-term detector requires multiple deal signals without a profile template", () => {
  assert.equal(isTransactionTermsCompanyIntro(""), false);
  assert.equal(isTransactionTermsCompanyIntro("主要条款包括优先清算权和反稀释安排"), true);
  assert.equal(isTransactionTermsCompanyIntro("1. 公司基本信息\n2. 创始团队\n主要条款包括优先清算权和反稀释安排"), false);
  assert.equal(isTransactionTermsCompanyIntro("公司是一家软件企业"), false);
});
