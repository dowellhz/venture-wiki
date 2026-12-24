const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildAcceptedFormattedSections,
  decideCompanySummaryUpdate,
  hasAcceptedFinancingUpdate,
  mergeDraftIntoExistingEntry,
  mergeExistingSections
} = require("../entry/entry-approval-merge-service.js");

test("approval merge accepts a shorter encyclopedic company summary", () => {
  const current = [
    "平台收获大量头部医疗机构认可",
    "如今，Candid Health 已成为数百家美国领先医疗服务提供者的财务记录系统和核心 RCM 平台，",
    "帮助医疗机构提升收入周期管理效率，并持续扩展产品覆盖范围与合作网络。"
  ].join(" ");
  const incoming = "Candid Health 是一家面向美国医疗服务提供者的收入周期管理软件公司。";
  const result = decideCompanySummaryUpdate({
    title: "Candid Health",
    current,
    incoming,
    normalizeWikiText: (value) => String(value || "").replace(/\s+/g, " ").trim()
  });

  assert.equal(result.value, incoming);
  assert.equal(result.decision.action, "accept");
  assert.equal(result.decision.reason, "concise_company_summary_upgrade");
});

test("approval merge resets canonical funding only for accepted financing updates", () => {
  assert.equal(hasAcceptedFinancingUpdate([{ field: "本轮融资", action: "accept" }]), true);
  assert.equal(hasAcceptedFinancingUpdate([{ field: "融资历史", action: "reject" }]), false);
  assert.equal(hasAcceptedFinancingUpdate([{ field: "财务与经营数据", action: "accept" }]), false);
});

test("approval merge replaces polluted existing financial section with clean regenerated value", () => {
  const polluted = [
    "商业模式 ## 投资领域 AI与智能化：AI应用",
    "## 本轮融资 | 时间 | 轮次 | 金额 | 投资方 |",
    "## 核心业务 逸文科技主要从事AR眼镜研发。",
    "## 融资历史 | 时间 | 轮次 | 金额 |",
    "## 近期动态 完成Pre-B轮融资。"
  ].join(" ");
  const regenerated = [
    "经营指标",
    "| 指标 | 数据 |",
    "| --- | --- |",
    "| 海外销量（截至2026年7月） | 数十万台 |",
    "| 盈利状态 | 持续盈利 |"
  ].join("\n");

  const result = mergeExistingSections(
    { sections: { 财务与经营数据: polluted }, formattedSections: {} },
    { 财务与经营数据: regenerated },
    {}
  );

  assert.equal(result.sections.财务与经营数据, regenerated);
  assert.equal(result.decisions[0].reason, "current_cross_section_pollution_cleanup");
});

test("approval merge accepts only valid formatted finance and financing decisions", () => {
  const existingFinance = { kind: "financialData", tables: [{ title: "old", headers: ["指标", "值"], rows: [["收入", "1"]] }] };
  const incomingFinance = { kind: "financialData", tables: [{ title: "new", headers: ["指标", "值"], rows: [["收入", "2"]] }] };
  const incomingRound = { kind: "financingData", section: "本轮融资", rounds: [{ round: "A轮", amount: "$10M" }] };
  const result = buildAcceptedFormattedSections({
    title: "Acme",
    formattedSections: { 财务与经营数据: existingFinance },
    companyIntroData: {}
  }, {
    财务与经营数据: incomingFinance,
    本轮融资: incomingRound,
    融资历史: { kind: "financingData", rounds: [] }
  }, {
    财务与经营数据: "| 指标 | 值 |\n| --- | --- |\n| 收入 | 2 |",
    本轮融资: "A轮 $10M"
  }, [
    { field: "财务与经营数据", action: "accept" },
    { field: "本轮融资", action: "accept" },
    { field: "融资历史", action: "accept" }
  ], {});
  assert.equal(result.财务与经营数据.tables[0].title, "new");
  assert.equal(result.本轮融资.rounds[0].round, "A轮");
  assert.equal(result.融资历史, undefined);
});

test("approval merge retains existing formatted values for rejected and invalid replacements", () => {
  const existing = {
    kind: "financialData",
    tables: [{ title: "old", headers: ["指标", "值"], rows: [["收入", "1"]] }]
  };
  const result = buildAcceptedFormattedSections({
    title: "Acme",
    formattedSections: { 财务与经营数据: existing }
  }, {
    财务与经营数据: { kind: "financialData", tables: [] }
  }, {}, [{ field: "财务与经营数据", action: "accept" }]);
  assert.equal(result.财务与经营数据.tables[0].title, "old");

  const rejected = buildAcceptedFormattedSections({
    title: "Acme",
    formattedSections: { 财务与经营数据: existing }
  }, {
    财务与经营数据: { kind: "financialData", tables: [{ headers: ["a"], rows: [["b"]] }] }
  }, {}, [{ field: "财务与经营数据", action: "reject" }]);
  assert.equal(rejected.财务与经营数据.tables[0].title, "old");
});

test("approval merge clears validated legacy financial pollution and structured fallback", () => {
  const existingFormatted = {
    kind: "financialData",
    tables: [{ title: "旧污染", headers: ["指标", "值"], rows: [["融资额", "2亿美元"]] }]
  };
  const merged = mergeExistingSections({
    sections: {
      财务与经营数据: "Mirendil 完成 2 亿美元种子轮融资，估值 10 亿美元。",
      核心业务: "AI 科研平台"
    },
    formattedSections: { 财务与经营数据: existingFormatted }
  }, {
    财务与经营数据: ""
  }, {}, {
    clearSections: ["财务与经营数据"]
  });
  const formatted = buildAcceptedFormattedSections({
    title: "Mirendil",
    formattedSections: { 财务与经营数据: existingFormatted }
  }, {}, merged.sections, merged.decisions);

  assert.equal(merged.sections.财务与经营数据, undefined);
  assert.equal(merged.sections.核心业务, "AI 科研平台");
  assert.equal(merged.decisions[0].reason, "validated_clear");
  assert.equal(formatted.财务与经营数据, undefined);
});

test("approval merge automatically clears financing-only legacy finance without a generated replacement", () => {
  const existingFormatted = {
    kind: "financialData",
    tables: [{ title: "旧污染", headers: ["指标", "值"], rows: [["融资额", "2亿美元"]] }]
  };
  const merged = mergeExistingSections({
    sections: {
      财务与经营数据: "Mirendil 完成 2 亿美元种子轮融资，估值 10 亿美元。",
      核心业务: "AI 科研平台"
    },
    formattedSections: { 财务与经营数据: existingFormatted }
  }, {}, {});
  const formatted = buildAcceptedFormattedSections({
    title: "Mirendil",
    formattedSections: { 财务与经营数据: existingFormatted }
  }, {}, merged.sections, merged.decisions);

  assert.equal(merged.sections.财务与经营数据, undefined);
  assert.equal(merged.sections.核心业务, "AI 科研平台");
  assert.equal(merged.decisions[0].reason, "invalid_existing_financial_clear");
  assert.equal(formatted.财务与经营数据, undefined);
});

test("approval merge handles plain section maps and empty formatted inputs", () => {
  const result = mergeExistingSections({ 摘要: "old" }, { 摘要: "new" });
  assert.equal(result.sections.摘要, "new");
  assert.deepEqual(buildAcceptedFormattedSections(), {});
});

test("approval merge replaces markdown reports and enriches evidence metadata", () => {
  const now = () => "2026-07-12T00:00:00.000Z";
  const sources = [{ id: "s1" }];
  const existing = {
    id: "e1",
    title: "Report",
    type: "行业",
    status: "已发布",
    sourceIds: [],
    tags: ["old"],
    versions: [],
    citations: { old: true }
  };
  const repo = {
    getEntrySources: () => sources,
    addEntrySourceIds: (entry, ids) => { entry.sourceIds = [...new Set([...(entry.sourceIds || []), ...ids])]; }
  };
  const result = mergeDraftIntoExistingEntry({
    existing,
    normalizedDraft: {
      renderMode: "markdown",
      formattedSections: {},
      researchPlan: { template: "industry" },
      sourceIds: ["s1"],
      tags: ["new"],
      fieldEvidence: []
    },
    content: {
      summary: "new summary",
      companyIntro: "# Markdown report",
      companyIntroData: {},
      sections: { 正文: "body" }
    },
    repo,
    draft: { createdAt: "2026-01-01" },
    reviewer: "tester",
    reason: "审核通过",
    now,
    normalizeSections: (_type, sections) => sections,
    normalizeCompanyIntroText: (value) => value,
    normalizeWikiText: (value) => value,
    citationEvidenceService: { buildEntryCitations: () => ({ s1: true }) },
    companyEvidenceService: null,
    mergePublishedCompanyAliases: () => ["Report Alias"]
  });
  assert.equal(result.existing, existing);
  assert.deepEqual(result.decisions, []);
  assert.equal(existing.renderMode, "markdown");
  assert.equal(existing.researchTemplate, "industry");
  assert.deepEqual(existing.sourceIds, ["s1"]);
  assert.deepEqual(existing.tags, ["old", "new"]);
  assert.deepEqual(existing.citations, { s1: true });
  assert.equal(existing.versions[0].reason, "审核通过并更新 Markdown 研究报告");
});
