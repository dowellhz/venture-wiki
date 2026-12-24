"use strict";

const { singleLine } = require("../shared/document-analysis-utils.js");

const BENCHMARK_TYPES = new Set([
  "current_market",
  "historical_distribution",
  "peer_comparison",
  "offer_price_implied"
]);
const PRICE_KINDS = new Set(["current", "offer_cap", "final_offer"]);
const SHARE_BASES = new Set(["pre_offer", "post_offer", "issued"]);

function formatProspectusValuationEvidenceInstructions() {
  return [
    "估值情景必须通过 baseFactId 引用 facts 中的权威收入事实，并分别输出 forecastPeriod 与 revenueGrowthPercent。不要在 assumptions 重复填写绝对收入金额，不要换算币种；impliedValue 固定写“由程序计算”，最终收入和隐含价值由系统计算。",
    "每个量化估值倍数必须通过 multipleBasisIds 引用 valuationEvidence.multipleBenchmarks。倍数基准必须有外部 evidence id 或招股书页码、明确指标、时点、基准类型和采用理由；没有可追踪倍数依据时 multiple 写“待核验”、multipleBasisIds 置空，不得凭经验或自由文本发明数字。",
    "必须优先抽取最新累计中期收入（Q1、H1、9M/YTD）及最新完整年度收入。预测年度收入不得低于同一年度已经实现的累计收入；系统会据此校验剩余期间收入和情景单调性。",
    "A/H 股、不同类别股份或发行前后股本必须逐类记录股数、股本口径、每股价格、价格类型、币种和时点。不同币种未提供可核验汇率及日期时不得合计总市值；不得把发行股份数、总股本或小数位混用。"
  ].join("\n");
}

function buildProspectusValuationEvidenceSchema() {
  return {
    valuationEvidence: {
      multipleBenchmarks: [{
        id: "稳定 benchmark id",
        metric: "PS|EV-Sales",
        multiple: "倍数或区间",
        benchmarkType: "current_market|historical_distribution|peer_comparison|offer_price_implied",
        asOf: "YYYY-MM-DD或明确期间",
        evidenceIds: ["外部 evidence id"],
        prospectusPages: [1],
        rationale: "采用该倍数的理由和边界"
      }],
      marketSnapshot: {
        asOf: "YYYY-MM-DD或明确期间",
        shareClasses: [{
          id: "稳定 share class id",
          shareClass: "A|H|ordinary等",
          shares: 100000000,
          shareBasis: "pre_offer|post_offer|issued",
          price: 10,
          priceKind: "current|offer_cap|final_offer",
          currency: "CNY|HKD|USD",
          asOf: "YYYY-MM-DD或明确期间",
          evidenceIds: ["外部 evidence id"],
          prospectusPage: 1
        }]
      }
    },
    valuationScenarios: [{
      scenario: "bear|base|bull",
      metric: "PS|EV-Sales",
      baseFactId: "facts 中的 revenue fact id",
      forecastPeriod: "2026-FY",
      revenueGrowthPercent: 10,
      assumptions: ["除收入绝对金额外的情景假设"],
      multiple: "倍数或区间；无依据时待核验",
      multipleBasisIds: ["valuationEvidence 中的 benchmark id"],
      impliedValue: "由程序计算",
      triggers: ["触发条件"],
      invalidators: ["失效条件"]
    }]
  };
}

function normalizeProspectusValuationScenarios(values) {
  const normalized = (Array.isArray(values) ? values : []).map((item) => ({
    scenario: enumValue(item?.scenario, new Set(["bear", "base", "bull"])) || "base",
    metric: singleLine(item?.metric).slice(0, 100),
    baseFactId: singleLine(item?.baseFactId).slice(0, 120),
    forecastPeriod: singleLine(item?.forecastPeriod).slice(0, 80),
    revenueGrowthPercent: normalizeOptionalNumber(item?.revenueGrowthPercent),
    assumptions: stringList(item?.assumptions).slice(0, 12),
    multiple: singleLine(item?.multiple).slice(0, 120),
    multipleBasisIds: stringList(item?.multipleBasisIds).slice(0, 12),
    impliedValue: singleLine(item?.impliedValue).slice(0, 200),
    triggers: stringList(item?.triggers).slice(0, 10),
    invalidators: stringList(item?.invalidators).slice(0, 10)
  }));
  const byScenario = new Map(normalized.map((item) => [item.scenario, item]));
  return defaultValuationScenarios().map((fallback) => byScenario.get(fallback.scenario) || fallback);
}

function defaultValuationScenarios() {
  return ["bear", "base", "bull"].map((scenario) => ({
    scenario,
    metric: "待选择",
    baseFactId: "",
    forecastPeriod: "",
    revenueGrowthPercent: null,
    assumptions: ["发行条款或可比估值证据待补"],
    multiple: "待核验",
    multipleBasisIds: [],
    impliedValue: "待发行条款确认",
    triggers: [],
    invalidators: []
  }));
}

function normalizeProspectusValuationEvidence(value = {}, {
  evidenceIds = new Set(),
  pageNumbers = new Set()
} = {}) {
  const multipleBenchmarks = normalizeMultipleBenchmarks(value.multipleBenchmarks, {
    evidenceIds,
    pageNumbers
  });
  const marketSnapshot = normalizeMarketSnapshot(value.marketSnapshot, {
    evidenceIds,
    pageNumbers
  });
  return {
    version: 1,
    multipleBenchmarks,
    marketSnapshot,
    diagnostics: [
      ...multipleBenchmarks.flatMap((item) => item.diagnostics),
      ...(marketSnapshot?.diagnostics || [])
    ]
  };
}

function normalizeMultipleBenchmarks(values = [], { evidenceIds, pageNumbers }) {
  return (Array.isArray(values) ? values : []).map((item, index) => {
    const id = singleLine(item?.id || `valuation_benchmark_${index + 1}`).slice(0, 120);
    const metric = normalizeProspectusValuationMetric(item?.metric);
    const multiple = parseProspectusValuationMultipleRange(item?.multiple);
    const benchmarkType = enumValue(item?.benchmarkType, BENCHMARK_TYPES);
    const asOf = singleLine(item?.asOf).slice(0, 40);
    const linkedEvidenceIds = stringList(item?.evidenceIds).filter((evidenceId) => evidenceIds.has(evidenceId));
    const prospectusPages = numberList(item?.prospectusPages).filter((page) => pageNumbers.has(page));
    const rationale = singleLine(item?.rationale).slice(0, 900);
    const diagnostics = [];
    if (!metric || !multiple) diagnostics.push(diagnostic("valuation_benchmark_invalid", id, "估值基准缺少受支持的指标或倍数"));
    if (!benchmarkType) diagnostics.push(diagnostic("valuation_benchmark_type_invalid", id, "估值基准类型不受支持"));
    if (!asOf) diagnostics.push(diagnostic("valuation_benchmark_as_of_missing", id, "估值基准缺少时点"));
    if (!linkedEvidenceIds.length && !prospectusPages.length) {
      diagnostics.push(diagnostic("valuation_benchmark_ungrounded", id, "估值倍数缺少可追踪来源"));
    }
    if (!rationale) diagnostics.push(diagnostic("valuation_benchmark_rationale_missing", id, "估值倍数缺少采用理由"));
    return {
      id,
      metric,
      multiple,
      benchmarkType,
      asOf,
      evidenceIds: linkedEvidenceIds,
      prospectusPages,
      rationale,
      grounded: diagnostics.length === 0,
      diagnostics
    };
  }).filter((item) => item.id).slice(0, 30);
}

function normalizeMarketSnapshot(value = {}, { evidenceIds, pageNumbers }) {
  if (!value || typeof value !== "object") return null;
  const asOf = singleLine(value.asOf).slice(0, 40);
  const shareClasses = (Array.isArray(value.shareClasses) ? value.shareClasses : [])
    .map((item, index) => normalizeShareClass(item, index, { evidenceIds, pageNumbers, fallbackAsOf: asOf }))
    .filter(Boolean)
    .slice(0, 12);
  if (!shareClasses.length) return null;
  const diagnostics = shareClasses.flatMap((item) => item.diagnostics);
  const currencies = new Set(shareClasses.filter((item) => item.grounded).map((item) => item.currency));
  if (currencies.size > 1) {
    diagnostics.push(diagnostic(
      "valuation_market_snapshot_fx_missing",
      "market_snapshot",
      "分类股份价格包含多个币种；未提供可核验汇率时不得合并为单一总市值"
    ));
  }
  const equityValueByCurrency = {};
  for (const item of shareClasses.filter((shareClass) => shareClass.grounded)) {
    equityValueByCurrency[item.currency] = round(
      Number(equityValueByCurrency[item.currency] || 0) + item.equityValueYi
    );
  }
  return {
    asOf,
    shareClasses,
    equityValueByCurrency,
    diagnostics
  };
}

function normalizeShareClass(item = {}, index, { evidenceIds, pageNumbers, fallbackAsOf }) {
  const shares = positiveNumber(item.shares);
  const price = positiveNumber(item.price);
  if (!shares && !price) return null;
  const id = singleLine(item.id || `share_class_${index + 1}`).slice(0, 120);
  const currency = enumValue(String(item.currency || "").toUpperCase(), new Set(["CNY", "HKD", "USD"]));
  const priceKind = enumValue(item.priceKind, PRICE_KINDS);
  const shareBasis = enumValue(item.shareBasis, SHARE_BASES);
  const asOf = singleLine(item.asOf || fallbackAsOf).slice(0, 40);
  const linkedEvidenceIds = stringList(item.evidenceIds).filter((evidenceId) => evidenceIds.has(evidenceId));
  const prospectusPage = pageNumbers.has(Number(item.prospectusPage)) ? Number(item.prospectusPage) : 0;
  const diagnostics = [];
  if (!shares || !price || !currency || !priceKind || !shareBasis || !asOf) {
    diagnostics.push(diagnostic("valuation_share_class_invalid", id, "分类股份缺少股数、价格、币种、时点、价格类型或股本口径"));
  }
  if (!linkedEvidenceIds.length && !prospectusPage) {
    diagnostics.push(diagnostic("valuation_share_class_ungrounded", id, "分类股份价格或股数缺少可追踪来源"));
  }
  return {
    id,
    shareClass: singleLine(item.shareClass || "ordinary").slice(0, 40),
    shares,
    shareBasis,
    price,
    priceKind,
    currency,
    asOf,
    evidenceIds: linkedEvidenceIds,
    prospectusPage,
    equityValueYi: shares && price ? round(shares * price / 100_000_000) : 0,
    grounded: diagnostics.length === 0,
    diagnostics
  };
}

function hasGroundedMultipleBasis(valuationEvidence = {}, basisIds = [], metric = "", multipleValue = "") {
  const requested = new Set(stringList(basisIds));
  if (!requested.size) return false;
  const requestedMultiple = parseProspectusValuationMultipleRange(multipleValue);
  if (!requestedMultiple) return false;
  const benchmarks = Array.isArray(valuationEvidence.multipleBenchmarks)
    ? valuationEvidence.multipleBenchmarks
    : [];
  return benchmarks.some((item) => requested.has(item.id)
    && item.grounded
    && normalizeProspectusValuationMetric(item.metric) === normalizeProspectusValuationMetric(metric)
    && requestedMultiple.low >= Number(item.multiple?.low)
    && requestedMultiple.high <= Number(item.multiple?.high));
}

function diagnostic(code, subjectId, message) {
  return { code, subjectId, message };
}

function stringList(values) {
  return (Array.isArray(values) ? values : []).map(singleLine).filter(Boolean);
}

function numberList(values) {
  return Array.from(new Set((Array.isArray(values) ? values : []).map(Number).filter((value) => Number.isInteger(value) && value > 0)));
}

function positiveNumber(value) {
  const number = Number(String(value ?? "").replace(/,/gu, ""));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function normalizeOptionalNumber(value) {
  if (value === "" || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeProspectusValuationMetric(value) {
  const metric = singleLine(value).toUpperCase().replace(/[\s_-]+/gu, "");
  if (metric === "PS" || metric === "P/S") return "P/S";
  if (metric === "EVSALES" || metric === "EV/SALES") return "EV/Sales";
  return "";
}

function parseProspectusValuationMultipleRange(value) {
  const values = Array.from(String(value || "").matchAll(/([0-9]+(?:\.[0-9]+)?)\s*x/giu))
    .map((match) => Number(match[1]))
    .filter((number) => Number.isFinite(number) && number > 0);
  if (!values.length) return null;
  return { low: Math.min(...values), high: Math.max(...values) };
}

function enumValue(value, allowed) {
  const normalized = singleLine(value);
  if (allowed.has(normalized)) return normalized;
  const lower = normalized.toLowerCase();
  return allowed.has(lower) ? lower : "";
}

function round(value) {
  return Number(Number(value).toFixed(6));
}

module.exports = {
  buildProspectusValuationEvidenceSchema,
  formatProspectusValuationEvidenceInstructions,
  hasGroundedMultipleBasis,
  normalizeProspectusValuationMetric,
  normalizeProspectusValuationScenarios,
  normalizeProspectusValuationEvidence,
  parseProspectusValuationMultipleRange
};
