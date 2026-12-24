"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveProspectusIndustryPlaybook, listProspectusIndustryPlaybooks } = require("../industry-prospectus/prospectus-industry-playbook-service.js");
const { normalizeDueDiligencePlan, MAX_RESEARCH_QUERIES } = require("../industry-prospectus/prospectus-research-plan-service.js");
const { normalizeResearchDossier } = require("../industry-prospectus/prospectus-research-dossier-service.js");
const {
  buildProspectusFactAuditPrompt,
  normalizeFactAudit
} = require("../industry-prospectus/prospectus-report-fact-audit-service.js");
const {
  buildProspectusAnalysisPrompt,
  buildProspectusRepairPrompt,
  buildProspectusResearchPlanPrompt
} = require("../industry-prospectus/prospectus-analysis-report-builder.js");
const { inspectProspectusAnalysisQuality } = require("../industry-prospectus/prospectus-analysis-quality-service.js");
const { buildValidProspectusReport, buildValidResearchDossier } = require("./helpers/industry-prospectus-fixtures.js");

test("prospectus industry playbooks expose sector-specific metrics without cloning workflows", () => {
  assert.equal(listProspectusIndustryPlaybooks().length, 6);
  assert.equal(resolveProspectusIndustryPlaybook("AI Infra").key, "ai_infrastructure");
  assert.ok(resolveProspectusIndustryPlaybook("ai_infrastructure").productMetrics.includes("MFU"));
  assert.equal(resolveProspectusIndustryPlaybook("unknown-sector").key, "generic");
});

test("due diligence plan binds bounded artifact searches to material claims", () => {
  const queries = Array.from({ length: 20 }, (_, index) => ({
    id: `q_${index}`,
    lane: index % 2 ? "technology" : "valuation",
    artifactType: index % 2 ? "paper" : "transaction",
    claimIds: ["claim_product"],
    query: `核验 ${index}`,
    priority: index < 2 ? "critical" : "medium"
  }));
  const plan = normalizeDueDiligencePlan({
    sectorKey: "ai_infrastructure",
    materialClaims: [{ id: "claim_product", category: "product", statement: "产品性能形成壁垒", importance: "critical", prospectusPages: [14] }],
    queries
  }, { companyName: "基流科技", companySearchName: "基流科技" });

  assert.equal(plan.queries.length, MAX_RESEARCH_QUERIES);
  assert.equal(plan.queries.every((item) => item.query.includes("基流科技")), true);
  assert.deepEqual(plan.queries[0].claimIds, ["claim_product"]);
  assert.equal(plan.searchBudget.totalQueries, MAX_RESEARCH_QUERIES);
  assert.equal(new Set(plan.queries.map((item) => item.coverageKey)).size, MAX_RESEARCH_QUERIES);
  assert.equal(plan.queries.filter((item) => item.sourceScope === "industry").length, 2);
  const artifactTypes = new Set(plan.queries.map((item) => item.artifactType));
  for (const required of ["customer_case", "paper", "benchmark", "patent", "industry_research", "filing", "regulatory", "transaction"]) {
    assert.equal(artifactTypes.has(required), true, `missing ${required}`);
  }
});

test("research plan rejects claims without an exact prospectus quote before report generation", () => {
  const plan = normalizeDueDiligencePlan({
    sectorKey: "ai_infrastructure",
    materialClaims: [
      {
        id: "unsupported_benchmark",
        category: "technology",
        statement: "推理性能优于所有主流竞品",
        prospectusPages: [18],
        prospectusQuote: "推理性能优于所有主流竞品"
      },
      {
        id: "grounded_margin",
        category: "financial",
        statement: "2025年整体毛利率为负",
        prospectusPages: [19],
        prospectusQuote: "2025年整体毛利率为-24.0%"
      }
    ],
    queries: [{ id: "q1", claimIds: ["unsupported_benchmark"], query: "独立性能测评" }]
  }, { companyName: "硅基流动", submittedCompanyName: "硅基流动" }, {
    pages: [
      { page: 18, text: "本页只披露知识产权和销售团队。" },
      { page: 19, text: "2025年整体毛利率为-24.0%。" }
    ]
  });

  assert.equal(plan.materialClaims.some((claim) => claim.id === "unsupported_benchmark"), false);
  assert.equal(plan.materialClaims.find((claim) => claim.id === "grounded_margin").grounding.status, "verified");
  assert.equal(plan.materialClaims.filter((claim) => claim.claimType === "research_question").length, 3);
  assert.equal(plan.claimGrounding.rejectedCount, 1);
  assert.equal(plan.queries.flatMap((item) => item.claimIds).includes("unsupported_benchmark"), false);
});

test("research dossier cannot turn research questions into company claims or rewrite grounded statements", () => {
  const plan = {
    materialClaims: [
      {
        id: "question_1",
        category: "technology",
        statement: "是否存在独立性能测评",
        claimType: "research_question",
        grounding: { status: "research_question" }
      },
      {
        id: "fact_1",
        category: "financial",
        statement: "2025年整体毛利率为-24.0%",
        claimType: "prospectus_fact",
        prospectusPages: [19],
        prospectusQuote: "2025年整体毛利率为-24.0%",
        grounding: { status: "verified", page: 19 }
      }
    ]
  };
  const dossier = normalizeResearchDossier({
    evidence: [{ id: "external_1", url: "https://example.com/benchmark", excerpt: "存在外部测评" }],
    claims: [
      { id: "question_1", statement: "公司声称性能行业第一", status: "contradicted", confidence: "high", evidenceIds: ["external_1"] },
      { id: "fact_1", statement: "毛利率高于70%", status: "contradicted", confidence: "high" },
      { id: "invented", statement: "计划外主张", status: "verified", confidence: "high" }
    ]
  }, {
    researchPlan: plan,
    externalSources: [{ url: "https://example.com/benchmark", title: "独立测评" }]
  });

  assert.deepEqual(dossier.claims.map((claim) => claim.id), ["question_1", "fact_1"]);
  assert.deepEqual(dossier.claims.map((claim) => claim.statement), ["是否存在独立性能测评", "2025年整体毛利率为-24.0%"]);
  assert.deepEqual(dossier.claims.map((claim) => claim.status), ["not_found", "company_claim_only"]);
});

test("research dossier keeps externally discovered facts outside prospectus claim verification", () => {
  const dossier = normalizeResearchDossier({
    evidence: [{
      id: "external_update",
      evidenceType: "recent_development",
      title: "公司完成第100万台产品交付",
      url: "https://example.com/company-update",
      finding: "公司在招股书截止日后完成第100万台产品交付"
    }],
    externalInsights: [{
      id: "insight_update",
      category: "recent_development",
      statement: "公司在招股书截止日后完成第100万台产品交付",
      significance: "补充招股书截止日后的商业化进展",
      novelty: "post_filing",
      evidenceIds: ["external_update"]
    }]
  }, {
    researchPlan: { materialClaims: [] },
    externalSources: [{
      title: "公司完成第100万台产品交付",
      url: "https://example.com/company-update"
    }]
  });

  assert.equal(dossier.version, 5);
  assert.equal(dossier.claims.length, 0);
  assert.equal(dossier.externalInsights.length, 1);
  assert.equal(dossier.externalInsights[0].canUseInBody, true);
  assert.equal(dossier.externalInsights[0].novelty, "post_filing");
  assert.equal(dossier.coverage.acceptedExternalInsightCount, 1);
});

test("the same prospectus policy is present before planning, generation, repair and audit", () => {
  const parsedProspectus = { pages: [{ page: 1, text: "招股书正文" }] };
  const prompts = [
    buildProspectusResearchPlanPrompt({ metadata: { companyName: "硅基流动" }, parsedProspectus }),
    buildProspectusAnalysisPrompt({ metadata: { companyName: "硅基流动" }, parsedProspectus }),
    buildProspectusRepairPrompt({ metadata: { companyName: "硅基流动" }, parsedProspectus }),
    buildProspectusFactAuditPrompt({ metadata: { companyName: "硅基流动" }, parsedProspectus, draftReport: "报告" })
  ];

  for (const prompt of prompts) {
    assert.match(prompt, /\[redemption_terms\]/u);
    assert.match(prompt, /\[calibrated_stance\]/u);
    assert.match(prompt, /\[ai_hypothesis_boundary\]/u);
    assert.match(prompt, /不得仅凭会计负债余额推导立即兑付/u);
  }
  assert.match(prompts[0], /prospectusQuote 必须/u);
  assert.match(prompts[0], /不采用统一的多来源门槛/u);
  assert.match(prompts[1], /AI 猜测（非事实）/u);
  assert.match(prompts[1], /externalInsights/u);
  assert.match(prompts[1], /一个可追溯来源即可写入正文/u);
  assert.match(prompts[1], /生成前验收契约/u);
  assert.match(prompts[1], /至少引用 6 个不同的真实招股书 Page N/u);
  assert.match(prompts[1], /没有完整假设时必须彻底省略附录标题/u);
  assert.match(prompts[3], /AI 推演附录涉及实名人物/u);
  assert.match(prompts[3], /不得形成 critical\/high finding/u);
});

test("research dossier preserves evidence limits and always has three valuation scenarios", () => {
  const plan = normalizeDueDiligencePlan({
    sectorKey: "ai_infrastructure",
    materialClaims: [
      { id: "claim_product", category: "product", statement: "产品性能形成壁垒", prospectusPages: [14] },
      { id: "claim_cash", category: "financial", statement: "现金流改善", prospectusPages: [200] },
      { id: "claim_value", category: "valuation", statement: "估值合理", prospectusPages: [120] }
    ],
    queries: []
  }, { companyName: "基流科技" });
  const dossier = normalizeResearchDossier({
    claims: [{ id: "claim_product", statement: "产品性能形成壁垒", status: "verified", confidence: "high", evidenceIds: ["e_1"] }],
    evidence: [{ id: "e_1", claimIds: ["claim_product"], relation: "support", evidenceType: "paper", title: "Hawkeye", url: "https://dl.acm.org/doi/example", finding: "底层诊断研究", limitation: "不是商业测评" }],
    valuationScenarios: [{ scenario: "base", metric: "PS", multiple: "10x" }],
    unresolvedQuestions: []
  }, { researchPlan: plan, externalSources: [{ title: "Hawkeye", url: "https://dl.acm.org/doi/example" }] });

  assert.equal(dossier.claims.length, 3);
  assert.equal(dossier.claims.find((item) => item.id === "claim_cash").status, "not_found");
  assert.equal(dossier.evidence[0].sourceTier, "A");
  assert.deepEqual(dossier.valuationScenarios.map((item) => item.scenario), ["bear", "base", "bull"]);
});

test("enhanced prospectus quality gate requires the report evidence matrix and warns on thin dossier shape", () => {
  const report = buildValidProspectusReport();
  const dossier = buildValidResearchDossier();
  assert.equal(inspectProspectusAnalysisQuality(report, { researchDossier: dossier }).ok, true);
  assert.match(inspectProspectusAnalysisQuality(report.replace("## 技术证据矩阵", ""), { researchDossier: dossier }).reason, /技术证据矩阵/);
  const thinDossier = inspectProspectusAnalysisQuality(report, { researchDossier: { ...dossier, claims: [] } });
  assert.equal(thinDossier.ok, true);
  assert.ok(thinDossier.warnings.some((warning) => /重大主张不足/u.test(warning)));
});

test("fact audit blocks high-severity numerical and attribution conflicts", () => {
  const audit = normalizeFactAudit({
    ok: true,
    findings: [{ severity: "high", code: "balance_vs_increase", reportClaim: "负债为5.53亿元", evidence: "Page 200期末余额7.15亿元", problem: "把增量误作余额", requiredCorrection: "改用期末余额" }],
    checked: ["负债余额"]
  });

  assert.equal(audit.ok, false);
  assert.equal(audit.blockingFindings.length, 1);
});

test("fact audit applies blocking severity floors to anonymous mappings and named-person biographies", () => {
  const audit = normalizeFactAudit({
    ok: true,
    findings: [
      { severity: "medium", category: "anonymous_entity_mapping", problem: "匿名客户被绑定为外部股东" },
      { severity: "low", category: "named_person_biography", problem: "董事年龄和导师关系没有直接证据" }
    ]
  });

  assert.equal(audit.ok, false);
  assert.deepEqual(audit.findings.map((item) => item.severity), ["critical", "high"]);
  assert.equal(audit.blockingFindings.length, 2);
});

test("fact audit treats model false with only medium and low findings as non-blocking warnings", () => {
  const audit = normalizeFactAudit({
    ok: false,
    findings: [
      { severity: "medium", category: "other", problem: "缺少补充页码" },
      { severity: "low", category: "other", problem: "建议进一步核验" }
    ]
  });

  assert.equal(audit.ok, true);
  assert.equal(audit.blockingFindings.length, 0);
});

test("fact audit does not block ordinary external content for lacking multiple sources", () => {
  const reportMatch = "据外部公开资料，公司在2025年推出新一代产品【W2】。";
  const audit = normalizeFactAudit({
    ok: false,
    findings: [{
      severity: "high",
      category: "external_provenance",
      claimRisk: "low",
      code: "single_source_only",
      reportClaim: reportMatch,
      reportMatch,
      problem: "该内容只有一个媒体来源",
      requiredCorrection: "补充第二来源"
    }]
  }, { draftReport: reportMatch });

  assert.equal(audit.ok, true);
  assert.equal(audit.findings[0].severity, "medium");
  assert.equal(audit.blockingFindings.length, 0);
  assert.ok(audit.limitations.some((item) => /不构成普通外部补充内容的发布阻断/u.test(item)));
});

test("fact audit treats findings as authoritative when model status is contradictory", () => {
  const audit = normalizeFactAudit({ ok: false, findings: [] });

  assert.equal(audit.ok, true);
  assert.equal(audit.blockingFindings.length, 0);
  assert.equal(audit.limitations.some((item) => item.includes("findings=[]")), true);
});

test("fact audit drops explicit no-op findings and grounds summarized claims to report text", () => {
  const report = [
    "| 中科曙光 | 综合毛利率26%，发明专利超600项 |",
    "| 润泽科技 | 2025年AIDC收入25.1亿元，毛利率48.5% |",
    "| 利通电子 | 持有3.3万P算力，毛利率超60% |",
    "招股书仅披露2024年超四千卡集群MFU为45%。"
  ].join("\n");
  const audit = normalizeFactAudit({
    ok: false,
    findings: [
      {
        severity: "high",
        category: "other",
        code: "peer_data",
        reportClaim: "中科曙光综合毛利率26%、润泽科技2025年AIDC收入25.1亿元、利通电子持有3.3万P算力",
        problem: "缺少来源",
        requiredCorrection: "删除无来源数据"
      },
      {
        severity: "high",
        category: "technical_attribution",
        code: "mfu_ok",
        reportClaim: "招股书仅披露2024年超四千卡集群MFU为45%",
        problem: "无实质问题",
        requiredCorrection: "无需修正"
      }
    ]
  }, { draftReport: report });

  assert.equal(audit.findings.length, 1);
  assert.equal(audit.blockingFindings.length, 1);
  assert.match(audit.findings[0].reportMatch, /中科曙光/u);
  assert.match(audit.findings[0].reportMatch, /利通电子/u);
  assert.equal(report.includes(audit.findings[0].reportMatch), true);
});

test("fact audit demotes an invented report claim that cannot be grounded", () => {
  const audit = normalizeFactAudit({
    ok: false,
    findings: [{
      severity: "high",
      category: "valuation",
      code: "invented_value",
      reportClaim: "Bear情景隐含价值50-100亿元，2026E收入约78亿元",
      problem: "数字错误",
      requiredCorrection: "改为7.3-14.6亿元"
    }]
  }, { draftReport: "| Bear | 1.0x-2.0x | 约7.3-14.6亿元（2026E收入7.28亿元） |" });

  assert.equal(audit.ok, true);
  assert.equal(audit.findings[0].severity, "medium");
  assert.equal(audit.findings[0].category, "other");
  assert.equal(audit.findings[0].reportMatch, "");
  assert.match(audit.limitations[0], /未能定位到报告原文/u);
});

test("fact audit demotes a numerical blocker whose grounded locator contains a different value", () => {
  const reportMatch = "2024年供应商A采购额为31.26亿元，占采购总额46.7%。";
  const audit = normalizeFactAudit({
    ok: false,
    findings: [{
      severity: "high",
      category: "numerical",
      code: "inventory_value_mismatch",
      reportClaim: "2023年存货约为21.61亿元",
      reportMatch,
      reportedValue: "21.61亿元",
      problem: "存货金额与招股书不一致",
      requiredCorrection: "改为招股书披露值"
    }]
  }, { draftReport: reportMatch });

  assert.equal(audit.ok, true);
  assert.equal(audit.findings[0].severity, "medium");
  assert.equal(audit.blockingFindings.length, 0);
  assert.match(audit.limitations.join("\n"), /未包含 reportedValue/u);
});

test("fact audit demotes a blocking finding whose quoted page evidence does not exist", () => {
  const report = "供应商J采购12,616千元（Page 165）。";
  const audit = normalizeFactAudit({
    ok: false,
    findings: [{
      severity: "critical",
      category: "anonymous_entity_mapping",
      code: "supplier_rows",
      reportClaim: report,
      reportMatch: report,
      evidenceBasis: "prospectus",
      evidencePage: 165,
      evidenceMatch: "2025年五大供应商为A、B、C、D、E",
      evidence: "Page 165",
      problem: "供应商J不存在",
      requiredCorrection: "删除供应商J"
    }]
  }, {
    draftReport: report,
    parsedProspectus: { pages: [{ page: 165, text: "2025年五大供应商为供应商F、供应商G、供应商H、供应商I、供应商J；供应商J采购12,616千元。" }] }
  });

  assert.equal(audit.ok, true);
  assert.equal(audit.findings[0].severity, "medium");
  assert.match(audit.limitations[0], /未能定位到招股书或档案证据/u);
});

test("fact audit keeps a blocking finding when report and page evidence are both grounded", () => {
  const report = "2025年收入为553.3百万元（Page 19）。";
  const audit = normalizeFactAudit({
    ok: false,
    findings: [{
      severity: "high",
      category: "numerical",
      code: "revenue_scale",
      reportClaim: report,
      reportMatch: report,
      reportedValue: "553.3百万元",
      evidenceBasis: "prospectus",
      evidencePage: 19,
      evidenceMatch: "2025年收入为55.3百万元",
      evidence: "Page 19",
      problem: "收入高算十倍",
      requiredCorrection: "改为55.3百万元"
    }]
  }, {
    draftReport: report,
    parsedProspectus: { pages: [{ page: 19, text: "2025年收入为55.3百万元，毛利率为-24.0%。" }] }
  });

  assert.equal(audit.ok, false);
  assert.equal(audit.blockingFindings[0].code, "revenue_scale");
  assert.equal(audit.blockingFindings[0].evidencePage, 19);
});
