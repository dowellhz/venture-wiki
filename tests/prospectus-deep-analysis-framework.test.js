"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildDeepGenerationCoverage,
  buildProspectusDeepAnalysisModules,
  buildProspectusDeepSynthesisPrompt,
  collectModulePreferredPages,
  selectModuleDossier
} = require("../industry-prospectus/prospectus-deep-analysis-framework.js");
const { selectProspectusEvidencePages } = require("../industry-prospectus/prospectus-evidence-selector.js");
const { inspectProspectusAnalysisQuality } = require("../industry-prospectus/prospectus-analysis-quality-service.js");
const { buildValidProspectusReport } = require("./helpers/industry-prospectus-fixtures.js");

test("prospectus evidence selector shares a bounded packet across evidence groups", () => {
  const groupTexts = [
    "公司資料 里程碑", "業務模式 收入明細", "五大客戶 佔收入", "市場份額 排名",
    "核心技術 專利", "綜合損益 現金流量表", "股權架構 投後估值", "所得款項用途 全球發售", "風險因素 關連交易"
  ];
  const pages = [
    { page: 1, text: "封面" },
    { page: 2, text: "目录" },
    ...groupTexts.map((text, index) => ({ page: index + 10, text }))
  ];

  const selected = selectProspectusEvidencePages(pages, { maxPages: 11, maxCharsPerPage: 1000 });
  const groups = new Set(selected.map((page) => page.evidenceGroup));

  for (const group of ["overview", "business", "customers", "industry", "technology", "financials", "ownership", "ipo", "risks"]) {
    assert.equal(groups.has(group), true, `missing ${group}`);
  }
});

test("prospectus evidence selector honors zero front and appendix budgets", () => {
  const pages = Array.from({ length: 12 }, (_, index) => ({ page: index + 1, text: `普通内容 ${index + 1}` }));
  const selected = selectProspectusEvidencePages(pages, {
    maxPages: 3,
    groupKeys: ["technology"],
    frontPageLimit: 0,
    appendixPageLimit: 0,
    coverageStartIndex: 5
  });

  assert.deepEqual(selected.map((page) => page.page), [6, 7, 8]);
  assert.equal(selected.every((page) => page.evidenceGroup === "coverage"), true);
});

test("deep analysis builds four topic packets with broad unique page coverage", () => {
  const pages = Array.from({ length: 120 }, (_, index) => ({
    page: index + 1,
    text: ["業務模式", "五大客戶", "市場份額", "核心技術 專利", "綜合損益 現金流量表", "股權架構", "全球發售", "風險因素 關連交易"][index % 8]
  }));
  const modules = buildProspectusDeepAnalysisModules({
    metadata: { companyName: "硅基流动" },
    parsedProspectus: { pages, pageCount: pages.length },
    researchPlan: {},
    researchDossier: {},
    externalSources: []
  });
  const coverage = buildDeepGenerationCoverage(modules, pages.length);

  assert.equal(modules.length, 4);
  assert.equal(modules.every((module) => module.pageNumbers.length >= 20), true);
  assert.equal(coverage.uniqueEvidencePageCount >= 40, true);
  assert.equal(coverage.expectedMinimumEvidencePages, 40);
});

test("deep synthesis receives the exact publication headings and acceptance contract before generation", () => {
  const prompt = buildProspectusDeepSynthesisPrompt({
    metadata: { companyName: "硅基流动" },
    moduleReports: [{ label: "财务质量", report: "模块证据 Page 88" }]
  });

  assert.match(prompt, /# 公司定位、发展历程与管理团队/u);
  assert.match(prompt, /# 未来展望、催化剂与待核验事项/u);
  assert.match(prompt, /生成前验收契约/u);
  assert.match(prompt, /正文不少于 12000 个中文字符/u);
  assert.match(prompt, /至少引用 12 个不同的真实招股书/u);
});

test("deep modules receive structured company timeline and industry research evidence", () => {
  const dossier = {
    companyTimeline: [{ event: "发布产品", prospectusPage: 12 }],
    industryResearch: [{ dimension: "competition", finding: "竞争分散", prospectusPage: 35 }]
  };

  assert.deepEqual(selectModuleDossier(dossier, ["product", "business"]).companyTimeline, dossier.companyTimeline);
  assert.deepEqual(selectModuleDossier(dossier, ["competition", "industry"]).industryResearch, dossier.industryResearch);
  assert.deepEqual(collectModulePreferredPages({}, dossier, ["product", "business"]), [12]);
  assert.deepEqual(collectModulePreferredPages({}, dossier, ["competition", "industry"]), [35]);
});

test("deep modules receive external insights that supplement the prospectus", () => {
  const dossier = {
    externalInsights: [{
      id: "insight_1",
      category: "recent_development",
      statement: "递表后完成新产品交付",
      evidenceIds: ["e_1"],
      canUseInBody: true
    }],
    evidence: [{
      id: "e_1",
      title: "期后进展",
      url: "https://example.com/update",
      finding: "递表后完成新产品交付"
    }]
  };
  const selected = selectModuleDossier(dossier, ["outlook", "ipo", "risk"]);

  assert.equal(selected.externalInsights.length, 1);
  assert.equal(selected.evidence.length, 1);
  assert.equal(selected.externalInsights[0].statement, "递表后完成新产品交付");
});

test("deep quality profile rejects summary-length reports and accepts section-dense reports", () => {
  const generation = { depthProfile: "deep", moduleCount: 4, uniqueEvidencePageCount: 40, expectedMinimumEvidencePages: 40 };
  assert.match(inspectProspectusAnalysisQuality(buildValidProspectusReport(), { generation }).reason, /正文过短/u);

  const deepReport = buildValidProspectusReport().replace(/(^# .+$)/gmu, (heading) => `${heading}\n\n${"深度证据分析。".repeat(130)}`);
  const quality = inspectProspectusAnalysisQuality(deepReport, { generation });
  assert.equal(quality.ok, true);
  assert.equal(quality.depth.applies, true);
});
