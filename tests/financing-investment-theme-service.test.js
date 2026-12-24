"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { Result } = require("../shared/result.js");
const {
  createFinancingInvestmentThemeService
} = require("../financing-analysis/financing-investment-theme-service.js");
const {
  normalizeFinancingInvestmentThemeAnalysis
} = require("../financing-analysis/financing-investment-theme-schema.js");
const {
  formatInvestmentThemesForPrompt
} = require("../financing-analysis/financing-investment-theme-formatter.js");

const events = [{
  id: "agent_a",
  companyName: "Agent A",
  region: "CN",
  financingRound: "A轮",
  business: "企业工作流 Agent",
  topicClassification: { topic: "ai", layer: "agent" }
}, {
  id: "agent_b",
  companyName: "Agent B",
  region: "OVERSEAS",
  financingRound: "Seed",
  business: "面向财务团队的工作流 Agent",
  topicClassification: { topic: "ai", layer: "agent" }
}];

test("investment theme service extracts auditable commonalities and research briefs", async () => {
  let capturedPrompt = "";
  const service = createFinancingInvestmentThemeService({
    structuredJsonModelService: {
      generateJson: async (request) => {
        capturedPrompt = request.prompt;
        return Result.ok({
          model: "theme-model",
          value: {
            sampleAssessment: {
              dataLimitations: ["金额披露不足"],
              distortions: ["单笔大额融资可能扭曲金额结构"],
              allowedConclusionStrength: "high"
            },
            capitalStructure: {
              stagePattern: "两起均为早期融资",
              amountPattern: "金额披露不足",
              geographyPattern: "中国与海外各一起",
              investorPattern: "投资方信息有限",
              interpretation: "当前只支持样本内判断"
            },
            selectedLenses: [{
              id: "commercialization_unit_economics",
              reason: "工作流产品需要验证可复制交付",
              requiredEvidence: ["续费率", "交付毛利"]
            }],
            themes: [validTheme()]
          }
        });
      }
    },
    now: () => "2026-08-03T00:00:00.000Z"
  });

  const result = await service.analyzeThemes({
    events,
    reportKind: "weekly",
    variant: "ai",
    from: "2026-07-27",
    to: "2026-08-02"
  });

  assert.equal(result.ok, true);
  assert.equal(result.analysis.status, "generated");
  assert.equal(result.analysis.version, "3");
  assert.equal(result.analysis.frameworkId, "vc-financing-analysis-v1");
  assert.equal(result.analysis.sampleAssessment.allowedConclusionStrength, "low");
  assert.equal(result.analysis.selectedLenses[0].id, "commercialization_unit_economics");
  assert.equal(result.analysis.themes[0].signalType, "commonality");
  assert.equal(result.analysis.insightCandidates.length, 1);
  assert.equal(result.analysis.insightCandidates[0].claimScope, "analysis");
  assert.equal(result.analysis.insightCandidates[0].priorThesisStatus, "initial_baseline");
  assert.ok(result.analysis.insightCandidates[0].qualityAssessment.overall >= 3);
  assert.deepEqual(result.analysis.themes[0].companyNames, ["Agent A", "Agent B"]);
  assert.equal(result.analysis.hasHistoricalBaseline, false);
  assert.match(capturedPrompt, /固定框架 vc-financing-analysis-v1/);
  assert.match(capturedPrompt, /禁止生成下周跟踪清单/);
  assert.match(capturedPrompt, /5—8 个彼此独立的 insight 候选/);
  assert.match(capturedPrompt, /最多 5 个主题/);
  assert.match(capturedPrompt, /agent_a/);
});

test("theme schema preserves cross-week thesis status when a historical baseline exists", () => {
  const result = normalizeFinancingInvestmentThemeAnalysis({
    insightCandidates: [{
      ...validTheme(),
      priorThesisStatus: "strengthened",
      priorThemeName: "企业 Agent 进入工作流",
      confidenceChange: "新增两起生产环境融资样本，置信度上升"
    }]
  }, {
    events,
    reportKind: "weekly",
    variant: "ai",
    hasHistoricalBaseline: true
  });

  const theme = result.analysis.themes[0];
  assert.equal(theme.priorThesisStatus, "strengthened");
  assert.equal(theme.priorThemeName, "企业 Agent 进入工作流");
  assert.match(formatInvestmentThemesForPrompt(result.analysis), /相对上期：增强/);
  assert.match(formatInvestmentThemesForPrompt(result.analysis), /置信度上升/);
});

test("theme schema drops unknown event ids and downgrades unsupported established trends", () => {
  const result = normalizeFinancingInvestmentThemeAnalysis({
    themes: [{
      ...validTheme(),
      maturity: "established",
      eventIds: ["agent_a", "unknown_company"]
    }]
  }, {
    events,
    reportKind: "weekly",
    variant: "ai",
    hasHistoricalBaseline: false
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.analysis.themes[0].eventIds, ["agent_a"]);
  assert.equal(result.analysis.themes[0].signalType, "notable_signal");
  assert.equal(result.analysis.themes[0].maturity, "uncertain");
  assert.equal(result.analysis.themes[0].evidenceLevel, "sample");
  assert.ok(result.analysis.themes[0].confidence <= 0.75);
  assert.match(result.analysis.warnings.join(" "), /缺少历史基线/);
});

test("theme schema rejects generic themes without counter evidence", () => {
  const result = normalizeFinancingInvestmentThemeAnalysis({
    themes: [{
      ...validTheme(),
      counterEvidence: []
    }]
  }, { events, reportKind: "weekly", variant: "ai" });

  assert.equal(result.analysis.themes.length, 0);
  assert.match(result.analysis.warnings.join(" "), /缺少共性、因果链、商业机制、赢家形态、投资含义或反向证据/);
});

test("theme schema retains eight insight candidates and selects the five highest scores", () => {
  const candidates = Array.from({ length: 8 }, (_, index) => ({
    ...validTheme(),
    id: `candidate_${index + 1}`,
    name: `候选 ${index + 1}`,
    qualityAssessment: {
      novelty: index + 1,
      reasoningCompleteness: index + 1,
      investmentRelevance: index + 1,
      crossEventSynthesis: index + 1,
      falsifiability: index + 1
    },
    invalidationConditions: [`证伪条件 ${index + 1}`]
  }));
  const result = normalizeFinancingInvestmentThemeAnalysis({ insightCandidates: candidates }, {
    events,
    reportKind: "weekly",
    variant: "ai"
  });

  assert.equal(result.ok, true);
  assert.equal(result.analysis.insightCandidates.length, 8);
  assert.equal(result.analysis.themes.length, 5);
  assert.deepEqual(result.analysis.themes.map((item) => item.id), [
    "candidate_5", "candidate_6", "candidate_7", "candidate_8", "candidate_4"
  ]);
  assert.ok(result.analysis.themes.every((item) => item.selected && item.claimScope === "analysis"));
  assert.equal(result.analysis.insightCandidates.at(-1).selected, false);
  assert.equal(result.analysis.insightQuality.candidateCount, 8);
  assert.equal(result.analysis.insightQuality.selectedCount, 5);
  const promptSection = formatInvestmentThemesForPrompt(result.analysis);
  assert.match(promptSection, /候选 insight 池/);
  assert.match(promptSection, /逐条检索验证后选择 3—5 条/);
  assert.match(promptSection, /主张类型：analysis/);
  assert.match(promptSection, /证伪条件/);
});

test("theme model outages are retained as non-blocking observable analysis", async () => {
  const service = createFinancingInvestmentThemeService({
    structuredJsonModelService: {
      generateJson: async () => Result.fail("model timeout")
    },
    now: () => "2026-08-03T00:00:00.000Z"
  });

  const result = await service.analyzeThemes({ events, reportKind: "weekly", variant: "ai" });

  assert.equal(result.ok, true);
  assert.equal(result.analysis.status, "unavailable");
  assert.equal(result.analysis.themes.length, 0);
  assert.equal(result.analysis.sampleAssessment.eventCount, 2);
  assert.equal(result.analysis.sampleAssessment.allowedConclusionStrength, "low");
  assert.match(result.analysis.warnings[0], /model timeout/);
});

test("unexpected theme model exceptions also degrade without blocking the report", async () => {
  const service = createFinancingInvestmentThemeService({
    structuredJsonModelService: {
      generateJson: async () => { throw new Error("transport closed"); }
    }
  });

  const result = await service.analyzeThemes({ events, reportKind: "weekly", variant: "ai" });

  assert.equal(result.ok, true);
  assert.equal(result.analysis.status, "unavailable");
  assert.match(result.analysis.warnings[0], /transport closed/);
});

function validTheme() {
  return {
    id: "workflow_delivery",
    name: "Agent 从演示转向工作流交付",
    maturity: "candidate_new_direction",
    evidenceLevel: "sample",
    confidence: 0.84,
    eventIds: ["agent_a", "agent_b"],
    commonalityDimensions: ["product", "customer", "commercialization"],
    sharedPattern: "两家公司都把 Agent 嵌入企业工作流作为产品重点",
    oneSentenceThesis: "资本从通用助手转向掌握高价值工作流的软件",
    trendInterpretation: "资本开始关注工作流控制和商业兑现",
    causalChain: ["企业试验预算转向生产预算", "产品接入关键工作流", "资本偏好发生变化", "价值沉淀到流程数据"],
    commercialMechanism: "通过持续订阅和按任务收费分享自动化价值",
    winnerArchetype: "拥有行业数据、深度集成和标准化交付能力的厂商",
    potentialMoats: ["工作流数据", "系统集成", "客户切换成本"],
    investorImplication: "优先观察标准化交付与持续付费能力",
    counterEvidence: ["收入仍可能依赖一次性定制项目"],
    industryResearchQuestions: ["客户预算是否从试验转向生产部署"],
    researchBrief: {
      definitionQuestions: ["工作流 Agent 的产品边界是什么"],
      demandQuestions: ["企业预算是否从试验转向生产部署"],
      valueChainQuestions: ["价值沉淀在模型还是工作流数据"],
      commercializationQuestions: ["续费和交付毛利是否改善"],
      competitionQuestions: ["现有 SaaS 厂商是否构成替代"],
      preferredSourceTypes: ["公司客户案例", "产品文档", "行业调查"]
    }
  };
}
