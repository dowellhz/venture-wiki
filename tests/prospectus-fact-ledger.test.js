"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeProspectusFactLedger
} = require("../industry-prospectus/prospectus-fact-ledger-service.js");
const {
  normalizeFactAudit
} = require("../industry-prospectus/prospectus-report-fact-audit-service.js");
const {
  applyProspectusFindingPatches
} = require("../industry-prospectus/prospectus-report-remediation-service.js");
const {
  createProspectusAnalysisService
} = require("../industry-prospectus/prospectus-analysis-service.js");
const {
  buildProspectusValuationModel
} = require("../industry-prospectus/prospectus-valuation-model.js");

const BAIWEI_PAGES = [
  {
    page: 23,
    text: "截至2026年3月31日止三个月，除所得税前利润为人民币3,384,022千元，所得税开支为人民币506,539千元。"
  },
  {
    page: 24,
    text: "截至2026年3月31日止三个月，期内利润为人民币2,877,483千元。"
  }
];

const BAIWEI_FACTS = [
  {
    id: "fact_2026_q1_profit_before_tax",
    domain: "financial",
    predicate: "profit_before_tax",
    period: "2026-Q1",
    scope: "consolidated",
    amount: { raw: "3,384,022", unit: "thousand", currency: "CNY" },
    page: 23,
    quote: "除所得税前利润为人民币3,384,022千元"
  },
  {
    id: "fact_2026_q1_income_tax",
    domain: "financial",
    predicate: "income_tax_expense",
    period: "2026-Q1",
    scope: "consolidated",
    amount: { raw: "506,539", unit: "thousand", currency: "CNY" },
    page: 23,
    quote: "所得税开支为人民币506,539千元"
  },
  {
    id: "fact_2026_q1_net_profit",
    domain: "financial",
    predicate: "net_profit",
    period: "2026-Q1",
    scope: "consolidated",
    amount: { raw: "2,877,483", unit: "thousand", currency: "CNY" },
    page: 24,
    quote: "期内利润为人民币2,877,483千元"
  }
];

function buildBaiweiDossier() {
  const ledger = normalizeProspectusFactLedger(BAIWEI_FACTS, BAIWEI_PAGES);
  return {
    version: 2,
    facts: ledger.facts,
    factLedger: {
      version: ledger.version,
      relations: ledger.relations,
      diagnostics: ledger.diagnostics
    }
  };
}

test("financial fact ledger keeps pre-tax profit, tax and net profit as distinct grounded facts", () => {
  const ledger = normalizeProspectusFactLedger(BAIWEI_FACTS, BAIWEI_PAGES);

  assert.equal(ledger.facts.length, 3);
  assert.equal(ledger.diagnostics.length, 0);
  assert.equal(ledger.facts.find((fact) => fact.predicate === "profit_before_tax").amount.normalized, "33.84022");
  assert.equal(ledger.facts.find((fact) => fact.predicate === "net_profit").amount.normalized, "28.77483");
  assert.equal(ledger.relations.length, 1);
  assert.equal(ledger.relations[0].status, "balanced");
  assert.equal(ledger.relations[0].difference, "0");
});

test("financial fact ledger rejects a model fact whose quote is not on the claimed page", () => {
  const ledger = normalizeProspectusFactLedger([{
    ...BAIWEI_FACTS[2],
    quote: "净利润为人民币3,384,022千元"
  }], BAIWEI_PAGES);

  assert.equal(ledger.facts.length, 0);
  assert.equal(ledger.diagnostics[0].code, "fact_quote_ungrounded");
});

test("financial fact ledger rejects a duplicate fact id instead of making reconciliation ambiguous", () => {
  const ledger = normalizeProspectusFactLedger([
    BAIWEI_FACTS[0],
    { ...BAIWEI_FACTS[2], id: BAIWEI_FACTS[0].id }
  ], BAIWEI_PAGES);

  assert.equal(ledger.facts.length, 1);
  assert.equal(ledger.diagnostics[0].code, "fact_id_duplicate");
});

test("financial fact ledger downgrades component revenue so valuation cannot treat the sum as total revenue", () => {
  const quote = "数据中心收入为人民币393.3百万元，而电信业务收入为人民币206.5百万元。";
  const ledger = normalizeProspectusFactLedger([{
    id: "fact_component_revenue",
    domain: "financial",
    predicate: "revenue",
    period: "2025-FY",
    scope: "consolidated",
    amount: { raw: "599.8", unit: "million", currency: "CNY" },
    page: 12,
    quote
  }], [{ page: 12, text: quote }]);

  assert.equal(ledger.facts[0].scope, "segment");
  assert.equal(ledger.diagnostics[0].code, "revenue_scope_downgraded");
  const valuation = buildProspectusValuationModel({
    version: 2,
    facts: ledger.facts,
    factLedger: ledger,
    valuationScenarios: ["bear", "base", "bull"].map((scenario) => ({
      scenario,
      metric: "PS",
      baseFactId: "fact_component_revenue",
      forecastPeriod: "2026-FY",
      revenueGrowthPercent: 10,
      multiple: "2x",
      impliedValue: "由程序计算",
      assumptions: [],
      triggers: [],
      invalidators: []
    }))
  });

  assert.equal(valuation.ok, false);
  assert.match(valuation.error, /收入基数/u);
});

test("fact audit reconciles Baiwei's mislabeled pre-tax profit to the authoritative net-profit fact", () => {
  const dossier = buildBaiweiDossier();
  const report = "招股书事实：2026年Q1净利润33.84亿元（Page 24）。";
  const audit = normalizeFactAudit({
    ok: false,
    findings: [{
      actionable: true,
      severity: "critical",
      category: "numerical",
      code: "net_profit_mislabeled",
      reportClaim: "2026年Q1净利润33.84亿元",
      reportMatch: "2026年Q1净利润33.84亿元（Page 24）",
      factIds: ["fact_2026_q1_net_profit"],
      reportedValue: "2026年Q1净利润33.84亿元",
      evidenceBasis: "prospectus",
      evidencePage: 24,
      evidenceMatch: "期内利润为人民币2,877,483千元",
      problem: "把税前利润误写成净利润",
      requiredCorrection: "净利润改为28.775亿元"
    }]
  }, {
    draftReport: report,
    parsedProspectus: { pages: BAIWEI_PAGES },
    researchDossier: dossier
  });

  assert.equal(audit.ok, false);
  assert.equal(audit.blockingFindings[0].patch.factId, "fact_2026_q1_net_profit");
  const patched = applyProspectusFindingPatches(report, audit.blockingFindings);
  assert.deepEqual(patched.appliedCodes, ["net_profit_mislabeled"]);
  assert.equal(patched.report, "招股书事实：2026年Q1净利润28.775亿元（Page 24）。");
});

test("fact audit refuses to apply a fact-ledger patch across currencies", () => {
  const dossier = buildBaiweiDossier();
  const report = "招股书事实：2026年Q1净利润33.84亿港元（Page 24）。";
  const audit = normalizeFactAudit({
    ok: false,
    findings: [{
      severity: "critical",
      category: "numerical",
      code: "net_profit_currency_conflict",
      reportMatch: "2026年Q1净利润33.84亿港元（Page 24）",
      factIds: ["fact_2026_q1_net_profit"],
      reportedValue: "2026年Q1净利润33.84亿港元",
      evidenceBasis: "prospectus",
      evidencePage: 24,
      evidenceMatch: "期内利润为人民币2,877,483千元",
      problem: "报告币种与权威事实账本不一致"
    }]
  }, {
    draftReport: report,
    parsedProspectus: { pages: BAIWEI_PAGES },
    researchDossier: dossier
  });

  assert.equal(audit.blockingFindings[0].patch, null);
});

test("fact audit never applies a net-profit scalar patch to a valuation range", () => {
  const dossier = buildBaiweiDossier();
  const report = "Base情景隐含股权价值为22.6-33.9亿元人民币。";
  const audit = normalizeFactAudit({
    ok: false,
    findings: [{
      severity: "critical",
      category: "valuation",
      code: "valuation_range_mismapped",
      reportMatch: report,
      factIds: ["fact_2026_q1_net_profit"],
      reportedValue: "22.6-33.9亿元",
      evidenceBasis: "prospectus",
      evidencePage: 24,
      evidenceMatch: "期内利润为人民币2,877,483千元",
      problem: "估值区间被错误映射到净利润事实"
    }]
  }, { draftReport: report, parsedProspectus: { pages: BAIWEI_PAGES }, researchDossier: dossier });

  assert.equal(audit.blockingFindings[0].patch, null);
  assert.equal(applyProspectusFindingPatches(report, audit.blockingFindings).report, report);
});

test("deterministic fact-ledger patch can repair a report even when the model repair service is unavailable", async () => {
  const dossier = buildBaiweiDossier();
  const report = "招股书事实：2026年Q1净利润33.84亿元（Page 24）。";
  const audit = normalizeFactAudit({
    ok: false,
    findings: [{
      severity: "critical",
      category: "numerical",
      code: "net_profit_mislabeled",
      reportClaim: "2026年Q1净利润33.84亿元",
      reportMatch: "2026年Q1净利润33.84亿元（Page 24）",
      factIds: ["fact_2026_q1_net_profit"],
      reportedValue: "33.84亿元",
      evidenceBasis: "prospectus",
      evidencePage: 24,
      evidenceMatch: "期内利润为人民币2,877,483千元",
      problem: "把税前利润误写成净利润",
      requiredCorrection: "净利润改为28.775亿元"
    }]
  }, {
    draftReport: report,
    parsedProspectus: { pages: BAIWEI_PAGES },
    researchDossier: dossier
  });
  const service = createProspectusAnalysisService();
  const repaired = await service.repairProspectusAnalysis({
    draftReport: report,
    quality: { reason: "事实冲突", factAudit: audit },
    researchDossier: dossier
  });

  assert.equal(repaired.ok, true);
  assert.match(repaired.report, /净利润28\.775亿元/u);
  assert.deepEqual(repaired.unresolvedFindingCodes, []);
});

test("model fallback repairs blocking findings one at a time", async () => {
  const calls = [];
  const service = createProspectusAnalysisService({
    structuredJsonModelService: {
      generateJson: async (request) => {
        calls.push(request.auditMeta.findingCode);
        const code = request.auditMeta.findingCode;
        return {
          ok: true,
          value: {
            edits: code === "customer_share"
              ? [{ code, match: "客户占比未披露", replacement: "最大客户占比17.2%" }]
              : [{ code, match: "Bear基数140亿元", replacement: "Bear基数113.02亿元" }]
          }
        };
      }
    }
  });
  const findings = [
    { code: "customer_share", reportMatch: "客户占比未披露", problem: "客户占比错误" },
    { code: "bear_base", reportMatch: "Bear基数140亿元", problem: "估值基数不一致" }
  ];
  const repaired = await service.repairProspectusAnalysis({
    draftReport: "客户占比未披露；Bear基数140亿元。",
    quality: { reason: "两项事实冲突", factAudit: { blockingFindings: findings } }
  });

  assert.equal(repaired.ok, true);
  assert.deepEqual(calls, ["customer_share", "bear_base"]);
  assert.equal(repaired.report, "最大客户占比17.2%；Bear基数113.02亿元。");
  assert.deepEqual(repaired.unresolvedFindingCodes, []);
});
