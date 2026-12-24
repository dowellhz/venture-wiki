"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  reconcileProspectusCitations
} = require("../industry-prospectus/prospectus-citation-integrity-service.js");
const {
  prepareProspectusAnalysisReport
} = require("../industry-prospectus/prospectus-report-contract-service.js");
const {
  buildValidProspectusReport,
  buildValidResearchDossier
} = require("./helpers/industry-prospectus-fixtures.js");

test("citation reconciliation keeps stable IDs and removes dangling model citations", () => {
  const reconciled = reconcileProspectusCitations(
    "正文引用 W2，同时误引 [W9]。\n\n# 参考来源\n\n[W2] 模型生成的错误标题。",
    { originalUrl: "https://example.com/filing.pdf" },
    [
      { citationId: "W1", title: "来源一", url: "https://example.com/one" },
      { citationId: "W2", title: "来源二", url: "https://example.com/two" }
    ]
  );

  assert.match(reconciled.report, /正文引用 W2/u);
  assert.doesNotMatch(reconciled.report, /W9/u);
  assert.match(reconciled.report, /\[W2\] 来源二/u);
  assert.doesNotMatch(reconciled.report, /\[W1\] 来源一/u);
  assert.deepEqual(reconciled.metrics.danglingCitationIds, ["W9"]);
});

test("accepted external insights are inserted into their report section with traceable citations", () => {
  const dossier = buildValidResearchDossier();
  dossier.evidence.push({
    id: "evidence_history",
    citationId: "W1",
    title: "公司官网历程",
    url: "https://example.com/history",
    sourceTier: "C",
    independence: "company"
  });
  dossier.externalInsights = [{
    id: "insight_history",
    category: "company_history",
    statement: "公司官网补充披露了招股书未展开的早期产品里程碑。",
    attribution: "据公司官网",
    evidenceIds: ["evidence_history"],
    limitation: "公司单方披露",
    accepted: true,
    canUseInBody: true
  }];
  dossier.anonymousEntityMappings = [{
    anonymousLabel: "客户C",
    resolvedName: "中际旭创（候选）",
    status: "not_verified"
  }];
  const report = buildValidProspectusReport().replace(
    "# 客户、供应商与商业质量",
    "# 客户、供应商与商业质量\n\n客户C可能是中际旭创（候选）。"
  );
  const prepared = prepareProspectusAnalysisReport({
    report,
    acquired: { originalUrl: "https://example.com/filing.pdf" },
    referenceSources: [{ citationId: "W1", title: "公司官网历程", url: "https://example.com/history" }],
    researchDossier: dossier
  });

  const companySection = prepared.report.indexOf("# 公司定位、发展历程与管理团队");
  const productSection = prepared.report.indexOf("# 产品、业务模式与收入结构");
  const supplement = prepared.report.indexOf("## 外部搜索补充", companySection);
  assert.equal(supplement > companySection && supplement < productSection, true);
  assert.match(prepared.report, /早期产品里程碑/u);
  assert.match(prepared.report, /\| W1 \|/u);
  assert.match(prepared.report, /\[W1\] 公司官网历程/u);
  assert.doesNotMatch(prepared.report, /中际旭创/u);
  assert.equal(prepared.contractAssembly.externalInsightMetrics.insertedExternalInsightCount, 1);
  assert.equal(prepared.contractAssembly.anonymousEntityMetrics.removedUnverifiedNameCount, 1);
});
