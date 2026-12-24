"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeProspectusValuationEvidence
} = require("../industry-prospectus/prospectus-valuation-evidence-service.js");
const {
  buildProspectusValuationModel
} = require("../industry-prospectus/prospectus-valuation-model.js");
const {
  applySafeProspectusValuationTable
} = require("../industry-prospectus/prospectus-valuation-table-builder.js");
const {
  inspectProspectusValuationScenarios
} = require("../industry-prospectus/prospectus-valuation-scenario-quality-service.js");
const {
  buildValidProspectusReport
} = require("./helpers/industry-prospectus-fixtures.js");

test("valuation evidence calculates each A/H share class without mixing currencies or share bases", () => {
  const valuationEvidence = normalizeProspectusValuationEvidence({
    marketSnapshot: {
      asOf: "2026-07-24",
      shareClasses: [
        {
          id: "a_current",
          shareClass: "A",
          shares: 1_169_734_641,
          shareBasis: "issued",
          price: 1010,
          priceKind: "current",
          currency: "CNY",
          evidenceIds: ["market_a"]
        },
        {
          id: "h_offer",
          shareClass: "H",
          shares: 54_500_000,
          shareBasis: "post_offer",
          price: 1010,
          priceKind: "offer_cap",
          currency: "HKD",
          prospectusPage: 20
        }
      ]
    }
  }, {
    evidenceIds: new Set(["market_a"]),
    pageNumbers: new Set([20])
  });

  assert.equal(valuationEvidence.marketSnapshot.shareClasses[0].equityValueYi, 11814.319874);
  assert.equal(valuationEvidence.marketSnapshot.shareClasses[1].equityValueYi, 550.45);
  assert.deepEqual(valuationEvidence.marketSnapshot.equityValueByCurrency, {
    CNY: 11814.319874,
    HKD: 550.45
  });
  assert.equal(
    valuationEvidence.marketSnapshot.diagnostics.some((item) => item.code === "valuation_market_snapshot_fx_missing"),
    true
  );
});

test("versioned valuation model requires grounded multiple ranges and a shared annual revenue fact", () => {
  const dossier = buildVersion5Dossier();
  const valuation = buildProspectusValuationModel(dossier);

  assert.equal(valuation.ok, true);
  assert.equal(valuation.model.version, 2);
  assert.equal(valuation.model.factAnchor.factId, "revenue_2025");
  assert.equal(valuation.model.scenarios[0].interimFloor.factId, "revenue_2026_q1");
  assert.equal(valuation.model.scenarios[0].remainingRevenueYi, 80);

  const ungrounded = buildProspectusValuationModel({
    ...dossier,
    valuationScenarios: dossier.valuationScenarios.map((scenario) => ({
      ...scenario,
      multipleBasisIds: []
    }))
  });
  assert.equal(ungrounded.ok, false);
  assert.equal(ungrounded.code, "valuation_multiple_ungrounded");

  const outsideRange = buildProspectusValuationModel({
    ...dossier,
    valuationScenarios: dossier.valuationScenarios.map((scenario) => (
      scenario.scenario === "bull" ? { ...scenario, multiple: "12x" } : scenario
    ))
  });
  assert.equal(outsideRange.ok, false);
  assert.equal(outsideRange.code, "valuation_multiple_ungrounded");
});

test("legacy dossiers keep their previous latest-revenue fallback behavior", () => {
  const dossier = buildVersion5Dossier();
  dossier.version = 2;
  dossier.valuationScenarios = dossier.valuationScenarios.map((scenario) => ({
    ...scenario,
    baseFactId: "legacy_model_reference"
  }));

  const valuation = buildProspectusValuationModel(dossier);
  assert.equal(valuation.ok, true);
  assert.equal(valuation.model.factAnchor.factId, "revenue_2025");
});

test("latest realized YTD revenue is a hard floor for full-year valuation scenarios", () => {
  const dossier = buildVersion5Dossier();
  dossier.facts[1] = {
    ...dossier.facts[1],
    amount: { ...dossier.facts[1].amount, normalized: "125" }
  };
  const valuation = buildProspectusValuationModel(dossier);

  assert.equal(valuation.ok, false);
  assert.equal(valuation.code, "valuation_forecast_below_realized_ytd");
  assert.match(valuation.error, /低于已实现累计收入/u);
});

test("unsafe numeric valuation automatically downgrades to publishable qualitative scenarios", () => {
  const dossier = buildVersion5Dossier();
  dossier.valuationScenarios = dossier.valuationScenarios.map((scenario) => ({
    ...scenario,
    multipleBasisIds: []
  }));
  const report = buildValidProspectusReport();
  const applied = applySafeProspectusValuationTable(report, dossier);

  assert.equal(applied.ok, true);
  assert.equal(applied.mode, "qualitative");
  assert.match(applied.report, /估值暂不量化/u);
  assert.doesNotMatch(applied.report, /10\.38亿元股权价值/u);
  const quality = inspectProspectusValuationScenarios(applied.report, {
    applies: true,
    researchDossier: dossier
  });
  assert.equal(quality.ok, true);
  assert.equal(quality.mode, "qualitative");
  assert.match(quality.warning, /结构化输入不足/u);

  const unsafeOriginal = inspectProspectusValuationScenarios(report, {
    applies: true,
    researchDossier: dossier
  });
  assert.equal(unsafeOriginal.ok, false);
  assert.match(unsafeOriginal.reason, /仍保留自由量化数字/u);
});

test("versioned quality gate accepts only the program-computed numeric scenario cells", () => {
  const dossier = buildVersion5Dossier();
  const applied = applySafeProspectusValuationTable(buildValidProspectusReport(), dossier);
  const quality = inspectProspectusValuationScenarios(applied.report, {
    applies: true,
    researchDossier: dossier
  });

  assert.equal(applied.ok, true);
  assert.equal(applied.mode, undefined);
  assert.equal(quality.ok, true);
  assert.match(applied.report, /2026-Q1已实现累计收入40亿元人民币/u);

  const tampered = applied.report.replace("600亿元人民币", "601亿元人民币");
  const tamperedQuality = inspectProspectusValuationScenarios(tampered, {
    applies: true,
    researchDossier: dossier
  });
  assert.equal(tamperedQuality.ok, false);
  assert.match(tamperedQuality.reason, /与结构化估值模型不一致/u);
});

function buildVersion5Dossier() {
  const valuationEvidence = normalizeProspectusValuationEvidence({
    multipleBenchmarks: [{
      id: "ps_envelope",
      metric: "PS",
      multiple: "1x-8x",
      benchmarkType: "peer_comparison",
      asOf: "2026-07-24",
      evidenceIds: ["peer_source"],
      rationale: "覆盖可核验同行当前 P/S 分布，情景倍数限制在该区间内"
    }]
  }, {
    evidenceIds: new Set(["peer_source"]),
    pageNumbers: new Set()
  });
  return {
    version: 5,
    facts: [
      revenueFact("revenue_2025", "2025-FY", 100, 10),
      revenueFact("revenue_2026_q1", "2026-Q1", 40, 11)
    ],
    factLedger: { relations: [] },
    valuationEvidence,
    valuationScenarios: [
      valuationScenario("bear", 20, "2x"),
      valuationScenario("base", 50, "4x"),
      valuationScenario("bull", 80, "8x")
    ]
  };
}

function revenueFact(id, period, value, page) {
  return {
    id,
    predicate: "revenue",
    period,
    scope: "consolidated",
    amount: {
      normalized: String(value),
      normalizedUnit: "hundred_million",
      currency: "CNY"
    },
    page,
    status: "verified"
  };
}

function valuationScenario(scenario, growth, multiple) {
  return {
    scenario,
    metric: "PS",
    baseFactId: "revenue_2025",
    forecastPeriod: "2026-FY",
    revenueGrowthPercent: growth,
    assumptions: [`${scenario} 经营假设`],
    multiple,
    multipleBasisIds: ["ps_envelope"],
    impliedValue: "由程序计算",
    triggers: [`${scenario} 触发条件`],
    invalidators: [`${scenario} 失效条件`]
  };
}
