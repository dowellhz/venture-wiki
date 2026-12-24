"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildProspectusValuationContext,
  collectProspectusValuationPages
} = require("../industry-prospectus/prospectus-valuation-context-service.js");
const { createProspectusAnalysisService } = require("../industry-prospectus/prospectus-analysis-service.js");
const { buildProspectusDeepSynthesisPrompt } = require("../industry-prospectus/prospectus-deep-analysis-framework.js");
const { inspectProspectusAnalysisQuality } = require("../industry-prospectus/prospectus-analysis-quality-service.js");
const { inspectProspectusValuationScenarios } = require("../industry-prospectus/prospectus-valuation-scenario-quality-service.js");
const { ensureProspectusValuationScenarioBoundary } = require("../industry-prospectus/prospectus-valuation-scenario-policy.js");
const {
  applyStructuredProspectusValuationTable,
  buildProspectusValuationScenarioTable,
  completeProspectusValuationScenarioTable
} = require("../industry-prospectus/prospectus-valuation-table-builder.js");
const { buildValidProspectusReport, buildValidResearchDossier } = require("./helpers/industry-prospectus-fixtures.js");

test("valuation context carries financial claims, scenario values and the financial module into synthesis", () => {
  const dossier = buildValidResearchDossier();
  const context = buildProspectusValuationContext({
    researchDossier: dossier,
    moduleReports: [{ key: "financial_quality", report: "2025年收入3.46亿元，Page 7。" }]
  });

  assert.equal(context.claims.some((claim) => claim.category === "financial"), true);
  assert.equal(context.claims.some((claim) => claim.category === "valuation"), true);
  assert.deepEqual(context.valuationScenarios.map((item) => item.scenario), ["bear", "base", "bull"]);
  assert.match(context.financialModuleExcerpt, /3\.46亿元/u);
  assert.deepEqual(collectProspectusValuationPages({}, dossier), [7, 9]);
});

test("deep synthesis receives structured valuation inputs and a non-empty scenario contract", () => {
  const prompt = buildProspectusDeepSynthesisPrompt({
    metadata: { companyName: "曦华科技" },
    researchDossier: buildValidResearchDossier(),
    moduleReports: [{ key: "financial_quality", label: "财务质量", report: "2025年收入3.46亿元，Page 7。" }]
  });

  assert.match(prompt, /结构化估值输入/u);
  assert.match(prompt, /financialModuleExcerpt/u);
  assert.match(prompt, /不得因此输出空情景表/u);
  assert.match(prompt, /"scenario": "bear"/u);
});

test("valuation quality rejects a table whose scenario rows drop known revenue and valuation values", () => {
  const report = buildValidProspectusReport().replace(
    /\| Bear \| 3\.46亿元[\s\S]*?\| Bull \| 3\.46亿元[^\n]+/u,
    [
      "| Bear | - | - | - | - | - | 增长失速 |",
      "| Base | - | - | - | - | - | 增长延续 |",
      "| Bull | - | - | - | - | - | 技术与客户验证 |"
    ].join("\n")
  );
  const finding = inspectProspectusValuationScenarios(report);

  assert.equal(finding.ok, false);
  assert.match(finding.reason, /Bear 情景收入基数为空/u);
  assert.equal(finding.repairFindings[0].code, "valuation_scenarios_incomplete");
});

test("valuation quality accepts concise P. page references", () => {
  const report = buildValidProspectusReport().replaceAll("Page 9", "P.274");
  const finding = inspectProspectusValuationScenarios(report);

  assert.equal(finding.ok, true);
});

test("valuation normalizer calculates missing scenario values from disclosed revenue and multiples", () => {
  const report = buildValidProspectusReport()
    .replaceAll(/\| (Bear|Base|Bull) \| 3\.46亿元 \| ([^|]+) \| ([^|]+) \| [^|]+ \| [^|]+ \|/gu, "| $1 | 3.46亿元 | $2 | $3 | 待定 | 待定 |");

  const completed = completeProspectusValuationScenarioTable(report);
  const repeated = completeProspectusValuationScenarioTable(completed.report);

  assert.equal(completed.ok, true);
  assert.equal(completed.changed, true);
  assert.match(completed.report, /3\.46亿元 × 1\.5x = 5\.19亿元/u);
  assert.match(completed.report, /3\.46亿元 × 3x = 10\.38亿元/u);
  assert.equal(inspectProspectusValuationScenarios(completed.report).ok, true);
  assert.equal(repeated.changed, false);
});

test("deep quality accepts three reproducible P/S equity-value scenarios", () => {
  const report = buildValidProspectusReport().replace(/(^# .+$)/gmu, (heading) => `${heading}\n\n${"深度证据分析。".repeat(130)}`);
  const generation = { depthProfile: "deep", moduleCount: 4, uniqueEvidencePageCount: 40, expectedMinimumEvidencePages: 40 };
  const quality = inspectProspectusAnalysisQuality(report, { generation });

  assert.equal(quality.ok, true);
  assert.equal(quality.valuationScenarios.ok, true);
  assert.deepEqual(quality.valuationScenarios.scenarios, ["bear", "base", "bull"]);
});

test("valuation quality rejects P/S presented as enterprise value without a net-debt bridge", () => {
  const report = buildValidProspectusReport().replace("隐含股权价值", "隐含企业价值");
  const finding = inspectProspectusValuationScenarios(report);

  assert.equal(finding.ok, false);
  assert.match(finding.reason, /P\/S 情景把结果误写为企业价值/u);
});

test("valuation boundary normalizer adds only the fixed assumption disclaimer", () => {
  const report = buildValidProspectusReport().replace(
    "系统情景假设（非事实）：以2025年收入3.46亿元（Page 9）为事实基数进行P/S敏感性分析。",
    "估值说明：以2025年收入3.46亿元（Page 9）为事实基数进行P/S测算。"
  );
  const normalized = ensureProspectusValuationScenarioBoundary(report);

  assert.match(normalized, /系统情景假设（非事实）：下表历史收入基数来自/u);
  assert.equal(ensureProspectusValuationScenarioBoundary(normalized), normalized);
  assert.equal(inspectProspectusValuationScenarios(normalized).ok, true);
});

test("valuation table builder deterministically carries the latest disclosed revenue into all scenarios", () => {
  const dossier = buildValidResearchDossier();
  dossier.claims[0] = {
    ...dossier.claims[0],
    category: "financial",
    grounding: {
      page: 13,
      quote: "收入由2023年的人民币150.1百万元增加至2024年的人民币244.1百万元，并进一步增加至2025年的人民币346.4百万元。",
      status: "verified"
    },
    prospectusPages: [13]
  };
  const built = buildProspectusValuationScenarioTable(dossier);

  assert.equal(built.ok, true);
  assert.equal(built.anchor.year, 2025);
  assert.equal(built.anchor.valueYi, 3.464);
  assert.match(built.table, /Base \| 2025A 3\.464亿元人民币（Page 13）/u);
  assert.match(built.table, /3\.464亿元人民币 × 3x = 10\.392亿元人民币/u);

  const blankReport = buildValidProspectusReport().replace(/\| 情景 \| 收入基数[\s\S]*?\| Bull \|[^\n]+/u, "| 情景 | 收入基数 | P/S倍数 |\n|---|---|---|\n| Bear | - | - |");
  const normalized = ensureProspectusValuationScenarioBoundary(blankReport);
  const applied = applyStructuredProspectusValuationTable(normalized, dossier);
  assert.equal(applied.ok, true);
  assert.equal(inspectProspectusValuationScenarios(applied.report).ok, true);
});

test("Momenta-style mixed valuation prose is normalized to one currency and program-computed values", () => {
  const dossier = buildValidResearchDossier();
  dossier.claims = [{
    id: "claim_momenta_revenue",
    category: "financial",
    grounding: { page: 412, quote: "截至2025年，公司收入为人民币2,413百万元。", status: "verified" },
    prospectusPages: [412]
  }];
  dossier.valuationScenarios = [
    { scenario: "bear", metric: "PS", assumptions: ["2025A收入24.13亿人民币"], multiple: "8x", impliedValue: "约320亿港元", triggers: ["增长放缓"], invalidators: [] },
    { scenario: "base", metric: "PS", assumptions: ["2026年预计收入36亿人民币"], multiple: "12x", impliedValue: "约600亿港元", triggers: ["交付延续"], invalidators: [] },
    { scenario: "bull", metric: "PS", assumptions: ["2027年预计收入48亿人民币"], multiple: "18x", impliedValue: "约1300亿港元", triggers: ["规模化兑现"], invalidators: [] }
  ];

  const built = buildProspectusValuationScenarioTable(dossier);

  assert.equal(built.ok, true);
  assert.equal(built.model.currency, "CNY");
  assert.match(built.table, /Bear \| 2025A 24\.13亿元人民币（Page 412）/u);
  assert.match(built.table, /24\.13亿元人民币 × 8x = 193\.04亿元人民币/u);
  assert.match(built.table, /36亿元人民币 × 12x = 432亿元人民币/u);
  assert.match(built.table, /48亿元人民币 × 18x = 864亿元人民币/u);
  assert.doesNotMatch(built.table, /320亿港元|600亿港元|1300亿港元/u);
  assert.equal(built.diagnostics.filter((item) => item.code === "valuation_proposed_value_overridden").length, 3);
});

test("valuation model does not reinterpret a foreign-currency forecast without an FX rate", () => {
  const dossier = buildValidResearchDossier();
  dossier.claims = [{
    category: "financial",
    grounding: { page: 412, quote: "2025年收入为人民币2,413百万元。", status: "verified" },
    prospectusPages: [412]
  }];
  dossier.valuationScenarios = dossier.valuationScenarios.map((scenario) => ({
    ...scenario,
    assumptions: scenario.scenario === "base" ? ["2026年预计收入36亿港元"] : ["2025A收入24.13亿人民币"]
  }));

  const built = buildProspectusValuationScenarioTable(dossier);

  assert.equal(built.ok, true);
  assert.match(built.table, /Base \| 2025A 24\.13亿元人民币（Page 412）/u);
  assert.match(built.table, /24\.13亿元人民币 × 3x = 72\.39亿元人民币/u);
  assert.equal(built.diagnostics.some((item) => item.code === "valuation_currency_conversion_rejected"), true);
});

test("structured P/S table normalizes contradictory implied enterprise value prose", () => {
  const dossier = buildValidResearchDossier();
  dossier.claims[0] = {
    category: "financial",
    grounding: { page: 13, quote: "2025年收入为人民币346.4百万元。", status: "verified" },
    prospectusPages: [13]
  };
  const report = buildValidProspectusReport().replace(
    "## Bear/Base/Bull 估值情景",
    "## Bear/Base/Bull 估值情景\n\n系统判断：隐含企业价值基于2025年收入。"
  );
  const applied = applyStructuredProspectusValuationTable(report, dossier);

  assert.equal(applied.ok, true);
  assert.doesNotMatch(applied.report, /隐含企业价值/u);
  assert.match(applied.report, /隐含股权价值基于2025年收入/u);
  assert.equal(inspectProspectusValuationScenarios(applied.report).ok, true);
});

test("authoritative revenue ledger prevents a tenfold valuation scale error", () => {
  const dossier = {
    version: 2,
    facts: [{
      id: "fact_revenue_2025",
      predicate: "revenue",
      period: "2025-FY",
      scope: "consolidated",
      amount: { normalized: "113.0248", normalizedUnit: "hundred_million", currency: "CNY" },
      page: 189,
      status: "verified"
    }],
    factLedger: { relations: [] },
    valuationModel: { version: 1, factAnchor: { year: 2025, valueYi: 11.3 }, scenarios: [] },
    valuationScenarios: [
      { scenario: "bear", metric: "PS", forecastPeriod: "2026-FY", revenueGrowthPercent: 10, assumptions: ["增长10%"], multiple: "0.2x", impliedValue: "由程序计算" },
      { scenario: "base", metric: "PS", forecastPeriod: "2026-FY", revenueGrowthPercent: 30, assumptions: ["增长30%"], multiple: "0.2x", impliedValue: "由程序计算" },
      { scenario: "bull", metric: "PS", forecastPeriod: "2026-FY", revenueGrowthPercent: 50, assumptions: ["增长50%"], multiple: "0.2x", impliedValue: "由程序计算" }
    ]
  };
  const built = buildProspectusValuationScenarioTable(dossier);

  assert.equal(built.ok, true);
  assert.equal(built.anchor.source, "fact_ledger");
  assert.match(built.table, /Bear \| 2026E 124\.327亿元人民币/u);
  assert.match(built.table, /Base \| 2026E 146\.932亿元人民币/u);
  assert.match(built.table, /Bull \| 2026E 169\.537亿元人民币/u);
  assert.doesNotMatch(built.table, /11\.3亿元|22\.68\.396/u);
});

test("prospectus repair applies valuation structure findings without rerunning the full report", async () => {
  const validReport = buildValidProspectusReport();
  const validSection = inspectProspectusValuationScenarios(validReport);
  assert.equal(validSection.ok, true);
  const blankReport = validReport.replace(
    /\| Bear \| 3\.46亿元[\s\S]*?\| Bull \| 3\.46亿元[^\n]+/u,
    [
      "| Bear | - | - | - | - | - | 增长失速 |",
      "| Base | - | - | - | - | - | 增长延续 |",
      "| Bull | - | - | - | - | - | 技术与客户验证 |"
    ].join("\n")
  );
  const structuralFinding = inspectProspectusValuationScenarios(blankReport);
  const replacement = inspectProspectusValuationScenarios(validReport).ok
    ? validReport.match(/## Bear\/Base\/Bull 估值情景\n\n([\s\S]*?)\n\n招股书事实/u)[1]
    : "";
  const service = createProspectusAnalysisService({
    structuredJsonModelService: {
      generateJson: async () => ({
        ok: true,
        value: { edits: [{ code: "valuation_scenarios_incomplete", match: structuralFinding.repairFindings[0].reportMatch, replacement }] },
        model: "test-model"
      })
    }
  });

  const repaired = await service.repairProspectusAnalysis({
    draftReport: blankReport,
    quality: { reason: structuralFinding.reason, repairFindings: structuralFinding.repairFindings },
    researchDossier: buildValidResearchDossier()
  });

  assert.equal(repaired.ok, true);
  assert.equal(inspectProspectusValuationScenarios(repaired.report).ok, true);
  assert.doesNotMatch(repaired.report, /\| Bear \| - \|/u);
});
