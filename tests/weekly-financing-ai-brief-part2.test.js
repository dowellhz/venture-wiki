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
  normalizeWeeklyResearchReportHeadings,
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

test("AI weekly variant is registered for all-region Monday workflow", () => {
  assert.equal(normalizeWeeklyFinancingVariant("人工智能"), "ai");
  assert.equal(getWeeklyFinancingVariant("ai").region, "all");
  assert.equal(getWeeklyFinancingVariant("ai").includePublishedUsCompanyRecords, true);
  assert.deepEqual(listScheduledWeeklyFinancingVariants(), ["cn", "overseas", "compare", "healthcare", "ai"]);
});

test("weekly topic evidence only projects a current authoritative directory classification", () => {
  const company = {
    id: "company_ai",
    title: "Example AI",
    summary: "提供企业级 AI Agent 平台。",
    sections: {
      核心业务: "向企业客户交付 AI Agent 平台。",
      投资领域: "AI 与智能化 / AI Agent"
    }
  };
  company.directoryCategoryClassification = {
    method: "ai",
    model: "test",
    classifiedAt: "2026-07-27T00:00:00.000Z",
    sourceSignature: getCompanyDirectoryClassificationSignature(company),
    categories: [{
      level1: "AI 与智能化",
      level2: "AI Agent",
      confidence: 0.94,
      reason: "核心产品为 AI Agent 平台"
    }]
  };

  const evidence = projectWeeklyFinancingTopicEvidence(company);

  assert.equal(evidence.directoryClassification.categories[0].level2, "AI Agent");
  assert.equal(evidence.investmentField, "AI 与智能化 / AI Agent");
  assert.match(evidence.business, /AI Agent/);
  assert.ok(investmentFieldTaxonomy.length > 10);
});

test("AI digest, email and research prompt preserve the dedicated structure", () => {
  const digest = buildWeeklyDigest([aiEvent("cn_ai", "CN", "星火智能", "agent"), aiEvent("overseas_ai", "OVERSEAS", "Agent Cloud", "infrastructure")], {
    from: "2026-07-20",
    to: "2026-07-26",
    variant: "ai"
  });
  digest.investmentThemes = themeAnalysis({
    eventIds: ["cn_ai", "overseas_ai"],
    companyNames: ["星火智能", "Agent Cloud"]
  });
  const markdown = renderWeeklyDigestMarkdown(digest);
  const prompt = buildWeeklyFinancingResearchPrompt(digest);

  assert.equal(digest.variant, "ai");
  assert.equal(digest.region, "all");
  assert.match(digest.title, /^AI 行业周报｜2026-07-26/);
  assert.match(markdown, /## 模型、基础设施与应用层/);
  assert.match(markdown, /## 中国 AI 融资概览/);
  assert.match(markdown, /## 海外 AI 融资概览/);
  assert.match(prompt, /# 本周核心行业判断/);
  assert.match(prompt, /# 行业阶段与关键变量/);
  assert.match(prompt, /# 战略群组与公司证据/);
  assert.match(prompt, /# 反向证据与证伪指标/);
  assert.match(prompt, /融资事实的唯一白名单/);
  assert.match(prompt, /面向 VC 投资人、合伙人与研究团队/);
  assert.match(prompt, /融资共性/);
  assert.match(prompt, /不得只列.*行业研究问题.*而不回答/);
  assert.match(prompt, /结论是分析假设/);
  assert.match(prompt, /正文只选择 5—8 家/);
  assert.match(prompt, /最近 4 周\/12 周基线/);
  assert.match(prompt, /原始口径和调整口径/);
  assert.match(prompt, /全量事件附录/);
  assert.match(prompt, /星火智能/);
  assert.match(prompt, /Agent Cloud/);
  assert.match(prompt, /企业 AI 从能力展示转向工作流交付/);
  assert.match(prompt, /收入仍主要依赖一次性定制/);
});

test("AI weekly report structure is investor-first and keeps formatting preferences nonblocking", () => {
  const valid = inspectWeeklyResearchReport(validAiReport(), { variant: "ai" });
  const shortBrief = inspectWeeklyResearchReport(
    validAiReport().replace(/本周 AI 融资事件反映模型、基础设施与应用层的持续演进。/g, "本周判断。"),
    { variant: "ai" }
  );
  const legacy = inspectWeeklyResearchReport(`${validAiReport()}\n# 摘要\n旧结构。`, { variant: "ai" });

  assert.equal(valid.ok, true);
  assert.deepEqual(valid.warnings, []);
  assert.equal(shortBrief.ok, true);
  assert.match(shortBrief.warnings.join("\n"), /600—900/);
  assert.equal(legacy.ok, false);
  assert.match(legacy.reason, /不应出现/);
});

test("AI weekly report normalization preserves supplemental content without mixing heading contracts", () => {
  const mixed = validAiReport()
    .replace(
      "# 行业阶段与关键变量",
      "# 数据偏差与待核验\n外部来源的金额口径与事件白名单不同，保留输入值。\n# 行业阶段与关键变量"
    )
    .replace(
      "# 战略群组与公司证据",
      "# 投资含义与反向证据\n资本拥挤可能削弱应用层的回报空间。\n# 战略群组与公司证据"
    );

  assert.equal(inspectWeeklyResearchReport(mixed, { variant: "ai" }).ok, false);

  const normalized = normalizeWeeklyResearchReportHeadings(mixed);

  assert.equal(inspectWeeklyResearchReport(normalized, { variant: "ai" }).ok, true);
  assert.doesNotMatch(normalized, /^# 数据偏差与待核验$/m);
  assert.doesNotMatch(normalized, /^# 投资含义与反向证据$/m);
  assert.match(normalized, /^## 数据偏差补充$/m);
  assert.match(normalized, /外部来源的金额口径与事件白名单不同/);
  assert.match(normalized, /^## 补充投资含义与反向证据$/m);
  assert.match(normalized, /资本拥挤可能削弱应用层的回报空间/);
});

test("AI investment manager focus keeps amount priority while covering both regions", () => {
  const events = [
    { ...aiEvent("overseas_top", "OVERSEAS", "Global Infra", "infrastructure"), financingAmount: "10亿元" },
    { ...aiEvent("cn_top", "CN", "中国模型", "model"), financingAmount: "5亿元" },
    { ...aiEvent("overseas_second", "OVERSEAS", "Agent OS", "agent"), financingAmount: "4亿元" },
    { ...aiEvent("cn_second", "CN", "具身科技", "embodied"), financingAmount: "3亿元" },
    { ...aiEvent("overseas_third", "OVERSEAS", "Vertical AI", "application"), financingAmount: "2亿元" }
  ];
  const digest = buildWeeklyDigest(events, {
    from: "2026-07-20",
    to: "2026-07-26",
    variant: "ai"
  });

  const selected = selectInvestmentManagerFocusEvents(digest, events, 4);

  assert.equal(selected[0].companyName, "Global Infra");
  assert.ok(selected.some((event) => event.region === "CN"));
  assert.ok(selected.some((event) => event.region === "OVERSEAS"));
});

test("AI research keeps critical financing fact conflicts as blocking after one repair", async () => {
  const digest = buildWeeklyDigest([aiEvent("cn_ai", "CN", "星火智能", "agent")], {
    from: "2026-07-20",
    to: "2026-07-26",
    variant: "ai"
  });
  let calls = 0;
  const report = validAiReport();
  const service = createWeeklyFinancingResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => {
        calls += 1;
        return { report, sources: [{ url: "https://example.com/source" }] };
      }
    },
    researchAuditService: {
      auditAiReport: async () => Result.ok({
        auditUnavailable: false,
        issues: [{
          severity: "high",
          type: "funding_fact_conflict",
          message: "融资金额与事件白名单冲突"
        }],
        blockingIssues: [{
          severity: "high",
          type: "funding_fact_conflict",
          message: "融资金额与事件白名单冲突"
        }],
        warnings: []
      })
    }
  });

  const result = await service.runWeeklyFinancingResearch({ digest });

  assert.equal(calls, 1);
  assert.equal(result.ok, false);
  assert.equal(result.status, "failed");
  assert.match(result.error, /critical\/high/);
  assert.equal(result.quality.factAudit.blockingIssues.length, 1);
  assert.deepEqual(result.quality.warnings || [], []);
});

test("AI research repair quarantines entity confusion without discarding repairable fact conflicts", () => {
  const trusted = aiEvent("trusted", "CN", "星火智能", "agent");
  const confused = {
    ...aiEvent("confused", "OVERSEAS", "Mirae", "application"),
    sourceUrls: ["https://miraeasset.example/about", "https://privacy.example/policy"]
  };
  const prompt = buildAiWeeklyResearchRepairPrompt({
    digest: buildWeeklyDigest([trusted, confused], {
      from: "2026-07-20",
      to: "2026-07-26",
      variant: "ai"
    }),
    report: validAiReport(),
    quality: { reason: "存在事实阻断" },
    factAudit: {
      issues: [{
        severity: "high",
        type: "entity_confusion",
        companyName: "Mirae",
        message: "来源属于同名资产管理公司"
      }, {
        severity: "high",
        type: "funding_fact_conflict",
        companyName: "星火智能",
        message: "融资金额与白名单冲突"
      }],
      blockingIssues: [{
        severity: "high",
        type: "entity_confusion",
        companyName: "Mirae",
        message: "来源属于同名资产管理公司"
      }, {
        severity: "high",
        type: "funding_fact_conflict",
        companyName: "星火智能",
        message: "融资金额与白名单冲突"
      }]
    }
  });

  assert.match(prompt, /本周融资事件白名单：星火智能/);
  assert.doesNotMatch(prompt, /允许写成本报告日期范围内融资事实的公司白名单：[^\n]*Mirae/);
  assert.match(prompt, /必须剥离的融资主体：[\s\S]*Mirae/);
  assert.match(prompt, /miraeasset\.example\/about/);
  assert.match(prompt, /只修正明确事实冲突并删除没有信息增量的废话/);
  assert.match(prompt, /融资共性 → 检索发现 → 为什么会发生/);
  assert.match(prompt, /观点无需保证正确/);
  assert.match(prompt, /不要生成跟踪任务/);
  assert.match(prompt, /必须保留作为判断证伪条件的可观察指标/);
});
