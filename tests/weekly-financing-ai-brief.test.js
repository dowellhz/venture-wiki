/* eslint no-unused-vars: 0 -- split scenario files share one fixture module */
"use strict";

const {
  assert,
  test,
  Result,
  investmentFieldTaxonomy,
  getCompanyDirectoryClassificationSignature,
  buildWeeklyDigest,
  renderWeeklyDigestMarkdown,
  buildWeeklyFinancingResearchPrompt,
  buildWeeklyInvestmentHistoricalBaseline,
  inspectWeeklyResearchReport,
  selectInvestmentManagerFocusEvents,
  buildAiWeeklyResearchRepairPrompt,
  createWeeklyFinancingResearchService,
  collectWeeklyFinancingEntityIsolations,
  filterIsolatedResearchSources,
  isolateWeeklyFinancingDigest,
  projectWeeklyFinancingTopicEvidence,
  createWeeklyAiEventClassificationService,
  getWeeklyFinancingVariant,
  listScheduledWeeklyFinancingVariants,
  normalizeWeeklyFinancingVariant,
  aiEvent,
  validAiReport,
  mixedThemeAnalysis,
  themeAnalysis
} = require("./helpers/weekly-financing-ai-brief-fixtures.js");

test("AI event classifier uses authoritative categories and only sends unresolved events to the model", async () => {
  const prompts = [];
  const service = createWeeklyAiEventClassificationService({
    structuredJsonModelService: {
      generateJson: async (request) => {
        prompts.push(request.prompt);
        return Result.ok({
          model: "classifier",
          value: {
            classifications: [{
              eventId: "ambiguous",
              included: true,
              confidence: 0.91,
              layer: "application",
              reason: "核心交付为 AI 原生软件",
              evidence: ["向客户交付模型驱动的研究软件"]
            }, {
              eventId: "uses_ai",
              included: false,
              confidence: 0.96,
              layer: "",
              reason: "主营为物流，AI 仅用于内部调度",
              evidence: ["物流运输服务"]
            }]
          }
        });
      }
    },
    now: () => "2026-07-27T00:00:00.000Z"
  });
  const result = await service.classifyEvents([{
    id: "authoritative",
    companyName: "ModelCo",
    topicEvidence: {
      directoryClassification: {
        method: "ai",
        categories: [{
          level1: "AI 与智能化",
          level2: "大模型",
          confidence: 0.95,
          reason: "对外交付基础模型 API"
        }]
      }
    }
  }, {
    id: "authoritative_non_ai",
    companyName: "Classified Logistics",
    topicEvidence: {
      business: "物流运输服务，使用 AI 优化调度",
      directoryClassification: {
        method: "ai",
        categories: [{
          level1: "物流与供应链",
          level2: "物流平台",
          confidence: 0.96,
          reason: "主营为物流平台"
        }]
      }
    }
  }, {
    id: "ambiguous",
    companyName: "Research Agent",
    topicEvidence: { business: "向客户交付模型驱动的研究软件" }
  }, {
    id: "uses_ai",
    companyName: "Logistics Co",
    topicEvidence: { business: "物流运输服务，使用 AI 优化内部调度" }
  }]);

  assert.equal(result.ok, true);
  assert.deepEqual(result.events.map((event) => event.id), ["authoritative", "ambiguous"]);
  assert.equal(result.events[0].topicClassification.method, "authoritative");
  assert.equal(result.events[1].topicClassification.method, "structured_ai");
  assert.match(prompts[0], /普通软件、医疗、教育、汽车/);
  assert.doesNotMatch(prompts[0], /Classified Logistics/);
  assert.equal(result.annotatedEvents[1].topicClassification.included, false);
  assert.equal(result.annotatedEvents[1].topicClassification.method, "authoritative");
});

test("AI weekly investment planning receives prior theses and twelve-week growth baseline", () => {
  const baseline = buildWeeklyInvestmentHistoricalBaseline({
    priorWeekContext: {
      available: true,
      digestId: "prior_ai",
      from: "2026-07-27",
      to: "2026-08-02",
      themes: [{ name: "Agent 工作流", thesis: "进入核心流程" }]
    },
    financingGrowth: {
      buckets: [
        { from: "2026-07-20", to: "2026-07-26", eventCount: 4, disclosedCount: 3, totalDisclosedAmountCny: 100000000, disclosureRate: 0.75 },
        { from: "2026-07-27", to: "2026-08-02", eventCount: 6, disclosedCount: 4, totalDisclosedAmountCny: 200000000, disclosureRate: 0.67 }
      ],
      warnings: []
    }
  });

  assert.equal(baseline.available, true);
  assert.equal(baseline.coverage.priorReportAvailable, true);
  assert.equal(baseline.coverage.nonEmptyGrowthBuckets, 2);
  assert.equal(baseline.priorReport.themes[0].name, "Agent 工作流");
  assert.equal(baseline.growthBuckets.length, 2);
});

test("AI investment manager focus keeps one card per company across duplicate events", () => {
  const events = [
    { ...aiEvent("mirendil_primary", "OVERSEAS", "Mirendil", "application"), financingAmount: "10亿元" },
    { ...aiEvent("mirendil_duplicate", "OVERSEAS", "Mirendil", "application"), financingAmount: "1亿元" },
    { ...aiEvent("global_infra", "OVERSEAS", "Global Infra", "infrastructure"), financingAmount: "5亿元" },
    { ...aiEvent("cn_model", "CN", "中国模型", "model"), financingAmount: "4亿元" }
  ];
  const digest = buildWeeklyDigest(events, {
    from: "2026-07-20",
    to: "2026-07-26",
    variant: "ai"
  });

  const selected = selectInvestmentManagerFocusEvents(digest, events, 4);

  assert.deepEqual(selected.map((event) => event.companyName), ["Mirendil", "Global Infra", "中国模型"]);
  assert.equal(selected[0].id, "mirendil_primary");
});

test("AI research retains an unpublishable draft when ODR is unavailable", async () => {
  const digest = buildWeeklyDigest([aiEvent("cn_ai", "CN", "星火智能", "agent")], {
    from: "2026-07-20",
    to: "2026-07-26",
    variant: "ai"
  });
  const service = createWeeklyFinancingResearchService({
    openDeepResearchClient: { isEnabled: () => false },
    now: () => "2026-07-27T00:00:00.000Z"
  });

  const result = await service.runWeeklyFinancingResearch({ digest });

  assert.equal(result.ok, false);
  assert.equal(result.status, "failed");
  assert.equal(result.quality.fallback, true);
  assert.equal(result.quality.retainedDraft, true);
  assert.equal(result.quality.publishable, false);
  assert.equal(result.quality.audience, "investor");
  assert.match(result.report, /# 本周核心行业判断/);
  assert.match(result.report, /# 行业边界与样本质量/);
  assert.match(result.report, /# 行业阶段与关键变量/);
  assert.match(result.report, /# 战略群组与公司证据/);
  assert.match(result.report, /# 反向证据与证伪指标/);
  assert.match(result.report, /# 事件与来源附录/);
  assert.match(result.report, /## 全量事件附录/);
  assert.match(result.report, /\| 公司 \| 当前判断 \|/);
  assert.doesNotMatch(result.report, /下周跟踪清单|下一步验证/);
  assert.match(result.report, /星火智能/);
  assert.doesNotMatch(result.report, /投资经理解读/);
});

test("AI entity isolation ignores external research companies outside the weekly event pool", () => {
  const events = [aiEvent("trusted", "CN", "星火智能", "agent")];
  const isolatedEntities = collectWeeklyFinancingEntityIsolations(events, [{
    severity: "high",
    type: "unknown_funding_company",
    claimScope: "external_research",
    companyName: "External Benchmark",
    message: "外部案例不是本周融资主体"
  }]);

  assert.deepEqual(isolatedEntities, []);
});

test("AI entity isolation rebuilds every report pool and removes polluted sources", () => {
  const trusted = aiEvent("trusted", "CN", "星火智能", "agent");
  const confused = {
    ...aiEvent("confused", "OVERSEAS", "Mirae", "application"),
    sourceUrls: ["https://miraeasset.example/about"]
  };
  const events = [trusted, confused];
  const digest = buildWeeklyDigest(events, {
    from: "2026-07-20",
    to: "2026-07-26",
    variant: "ai"
  });
  digest.investmentThemes = mixedThemeAnalysis();
  const isolatedEntities = collectWeeklyFinancingEntityIsolations(events, [{
    severity: "high",
    type: "entity_confusion",
    companyName: "Mirae",
    message: "来源属于同名资产管理公司"
  }]);
  const isolated = isolateWeeklyFinancingDigest(digest, events, isolatedEntities);
  const projectedNames = [
    ...isolated.digest.cnEvents,
    ...isolated.digest.overseasEvents,
    ...isolated.digest.keyCompanies,
    ...isolated.digest.topAmountEvents,
    ...isolated.digest.earlyStageEvents
  ].map((event) => event.companyName);
  const sources = filterIsolatedResearchSources([
    { url: "https://miraeasset.example/about" },
    { url: "https://trusted.example/source" }
  ], isolatedEntities);

  assert.equal(isolated.changed, true);
  assert.deepEqual(isolated.events.map((event) => event.companyName), ["星火智能"]);
  assert.ok(projectedNames.every((name) => name !== "Mirae"));
  assert.equal(isolated.digest.entityIsolation.count, 1);
  assert.equal(isolated.digest.investmentThemes.themes.length, 0);
  assert.match(isolated.digest.investmentThemes.warnings.join(" "), /实体隔离后已移除 1 个/);
  assert.deepEqual(sources, [{ url: "https://trusted.example/source" }]);
});
