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

test("progressive company analysis normalizes compact tables and injects field evidence", async () => {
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
      content = JSON.stringify({ basicInfo: { 公司名称: "星辰天合" } });
    } else if (field === "财务与经营数据") {
      content = JSON.stringify({
        text: "以下为财务数据： | 指标 | 2023年 | 2024年 | 2025年前九个月 | | --- | --- | --- | --- | | 总收入（百万元） | 166.8 | 172.5 | 194.9 | | 毛利率 | 58.9% | 59.7% | 71.3% |"
      });
    } else if (field === "融资历史") {
      content = JSON.stringify({
        text: "| 时间 | 轮次 | 金额 | 投资方 | 估值 | | --- | --- | --- | --- | --- | | 2021年9月 | E轮 | 7.1亿元 | 博裕投资、君联资本 | - | | 2021年12月 | F轮 | 4亿元 | 源码资本、云晖资本 | - |"
      });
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
      analyzeLocally: () => ({ title: "星辰天合", type: "公司", summary: "", sections: {}, confidence: "0.1" }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const result = await service.analyzeMaterial({
      title: "星辰天合.pdf",
      companyName: "星辰天合",
      text: [
        "收入由2023年的人民币166.8百万元增加至2024年的人民币172.5百万元。",
        "2025年前九个月收入为人民币194.9百万元。",
        "9月3日，星辰天合完成7.1亿元人民币E轮股权融资，本轮融资由博裕投资领投。",
        "近日，星辰天合宣布完成4亿元人民币F轮融资，本轮由源码资本、云晖资本参与。"
      ].join("\n")
    });

    assert.match(result.sections.财务与经营数据, /\| 指标 \| 2023年 \| 2024年 \| 2025年前九个月 \|/);
    assert.match(result.sections.财务与经营数据, /\n\| --- \| --- \| --- \| --- \|\n/);
    assert.match(result.sections.财务与经营数据, /\| 总收入（百万元） \| 166\.8 \| 172\.5 \| 194\.9 \|/);
    assert.equal(result.formattedSections.财务与经营数据.tables.length, 1);
    assert.deepEqual(Array.from(result.formattedSections.财务与经营数据.tables[0].headers), ["指标", "2023年", "2024年", "2025年前九个月"]);
    assert.match(result.sections.融资历史, /\| 2021年9月 \| E轮 \| 7\.1亿元 \| 博裕投资、君联资本 \| - \|/);
    const financialRequest = requests.find((request) => {
      const user = request.messages.find((message) => message.role === "user")?.content || "";
      return user.includes("当前字段：财务与经营数据");
    });
    assert.match(financialRequest.messages.find((message) => message.role === "user").content, /字段强证据片段/);
    assert.match(financialRequest.messages.find((message) => message.role === "user").content, /166\.8百万元/);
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

test("progressive company analysis preserves existing revenue table when generated finance regresses", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  const previousProgressive = testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
  const previousGroups = testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = "1";
  testEnv.DEEPSEEK_PROGRESSIVE_GROUPS = "0";
  const previousFetch = global.fetch;
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    const system = body.messages.find((message) => message.role === "system")?.content || "";
    const user = body.messages.find((message) => message.role === "user")?.content || "";
    const field = user.match(/当前字段：([^\n]+)/)?.[1] || "";
    const content = system.includes("只抽取公司基本信息")
      ? JSON.stringify({ basicInfo: { 公司名称: "星辰天合" } })
      : JSON.stringify({
        text: field === "财务与经营数据"
          ? "客户数量：已获得超过1000家大型政企机构部署。现金流方面：公司过往录得经营现金净流出。"
          : ""
      });
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content } }] })
    };
  };

  try {
    const existingFinance = [
      "| 指标 | 2023年 | 2024年 | 2025年前九个月 |",
      "| --- | --- | --- | --- |",
      "| 总收入（百万元） | 166.8 | 172.5 | 194.9 |",
      "| 毛利率 | 58.9% | 59.7% | 71.3% |"
    ].join("\n");
    const service = createModelAnalysisService({
      getModelConfig: () => ({ baseUrl: "https://api.example.com", model: "deepseek-v4-pro" }),
      appendAuditEvent: async () => {},
      buildSystemPrompt: () => "system prompt",
      buildModelInput: async () => "RAG 摘要正文",
      analyzeLocally: () => ({
        title: "星辰天合",
        type: "公司",
        summary: "",
        sections: { 财务与经营数据: existingFinance },
        confidence: "0.1"
      }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const result = await service.analyzeMaterial({
      title: "星辰天合.pdf",
      companyName: "星辰天合",
      text: "收入由2023年的人民币166.8百万元增加至2024年的人民币172.5百万元。"
    });

    assert.equal(result.sections.财务与经营数据, existingFinance);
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

test("progressive company analysis reports field result statuses", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  const previousProgressive = testEnv.DEEPSEEK_PROGRESSIVE_FIELDS;
  const previousGroups = testEnv.DEEPSEEK_PROGRESSIVE_GROUPS;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  testEnv.DEEPSEEK_PROGRESSIVE_FIELDS = "1";
  testEnv.DEEPSEEK_PROGRESSIVE_GROUPS = "0";
  const previousFetch = global.fetch;
  const progressEvents = [];
  const existingFinance = [
    "| 指标 | 2024年 |",
    "| --- | --- |",
    "| 收入 | 1亿元 |"
  ].join("\n");
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    const system = body.messages.find((message) => message.role === "system")?.content || "";
    const user = body.messages.find((message) => message.role === "user")?.content || "";
    const field = user.match(/当前字段：([^\n]+)/)?.[1] || "";
    let content = "{}";
    if (system.includes("只抽取公司基本信息")) {
      content = JSON.stringify({ basicInfo: { 公司名称: "测试公司" } });
    } else if (field === "摘要") {
      content = JSON.stringify({ text: "测试公司是一家企业服务公司。" });
    } else if (field === "财务与经营数据") {
      content = JSON.stringify({ text: "公司收入增长。" });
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
      analyzeLocally: () => ({
        title: "测试公司",
        type: "公司",
        summary: "",
        sections: { 财务与经营数据: existingFinance },
        confidence: "0.1"
      }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    await service.analyzeMaterial({
      title: "测试公司.pdf",
      companyName: "测试公司",
      text: "测试公司收入增长。"
    }, {
      reportProgress: (event) => progressEvents.push(event)
    });

    const byField = new Map(progressEvents
      .filter((event) => event.stage === "field-update" && event.field)
      .map((event) => [event.field, event.fieldStatus]));
    assert.equal(byField.get("摘要"), "done");
    assert.equal(byField.get("公司简介"), "failed_no_evidence");
    assert.equal(byField.get("财务与经营数据"), "kept_existing");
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

test("progressive company analysis injects risk evidence into risk field", async () => {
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
      ? JSON.stringify({ basicInfo: { 公司名称: "阶跃星辰" } })
      : JSON.stringify({
        text: field === "风险与问题"
          ? "公开报道提到，5亿元收入如何支撑100亿美元估值是核心疑问，且存在资源分配博弈和系统集成隐患。"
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
      buildModelInput: async () => "RAG 摘要正文",
      analyzeLocally: () => ({ title: "阶跃星辰", type: "公司", summary: "", sections: {}, confidence: "0.1" }),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const result = await service.analyzeMaterial({
      title: "阶跃星辰",
      companyName: "阶跃星辰",
      text: [
        "但5亿元收入如何支撑100亿美元估值？这是核心疑问。",
        "行业人士认为其存在资源分配博弈和系统集成两大隐患。"
      ].join("\n")
    });

    assert.match(result.sections.风险与问题, /估值|隐患/);
    const riskRequest = requests.find((request) => {
      const user = request.messages.find((message) => message.role === "user")?.content || "";
      return user.includes("当前字段：风险与问题");
    });
    const riskUser = riskRequest.messages.find((message) => message.role === "user").content;
    assert.match(riskUser, /字段强证据片段/);
    assert.match(riskUser, /100亿美元估值/);
    assert.match(riskUser, /系统集成两大隐患/);
    assert.match(riskUser, /不要只写进「观点」/);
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
