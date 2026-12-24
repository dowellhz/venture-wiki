"use strict";

const { Result } = require("../shared/result.js");
const { singleLine } = require("../shared/document-analysis-utils.js");
const { isAuthoritativeFact } = require("./prospectus-fact-ledger-service.js");
const {
  hasGroundedMultipleBasis,
  normalizeProspectusValuationMetric: normalizeMetric,
  parseProspectusValuationMultipleRange: parseMultipleRange
} = require("./prospectus-valuation-evidence-service.js");

const SCENARIOS = Object.freeze(["bear", "base", "bull"]);
const MONEY_PATTERN = /(?:(人民币|港元|港币|美元|美金|RMB|CNY|HKD|USD)\s*)?([0-9][0-9,.]*)\s*(百萬元|百万元|億元|亿元|億|亿|萬元|万元)(?:\s*(人民币|港元|港币|美元|美金|RMB|CNY|HKD|USD))?/giu;

function buildProspectusValuationModel(researchDossier = {}) {
  const proposals = normalizeScenarioProposals(researchDossier.valuationScenarios);
  if (proposals.length !== SCENARIOS.length) return valuationFail("valuation_scenarios_incomplete", "结构化尽调档案缺少完整估值情景");
  const metric = normalizeMetric(proposals[0].metric);
  if (!metric || proposals.some((item) => normalizeMetric(item.metric) !== metric)) {
    return valuationFail("valuation_metric_unsupported", "估值情景指标不一致或不支持");
  }
  const currentContract = Number(researchDossier.version || 0) >= 5;
  if (currentContract) {
    const baseFactIds = new Set(proposals.map((item) => item.baseFactId).filter(Boolean));
    if (baseFactIds.size !== 1 || proposals.some((item) => !item.baseFactId)) {
      return valuationFail("valuation_base_fact_invalid", "量化估值情景必须引用同一个权威年度收入事实");
    }
    const ungrounded = proposals.find((item) => !hasGroundedMultipleBasis(
      researchDossier.valuationEvidence,
      item.multipleBasisIds,
      metric,
      item.multiple
    ));
    if (ungrounded) {
      return valuationFail(
        "valuation_multiple_ungrounded",
        `${ungrounded.scenario} 情景估值倍数缺少同指标的可追踪基准`
      );
    }
  }
  const anchor = findLatestRevenueFact(researchDossier, proposals);
  if (!anchor) return valuationFail("valuation_revenue_anchor_missing", "结构化尽调档案缺少可定位收入基数");
  if (currentContract && anchor.periodType !== "actual") {
    return valuationFail("valuation_revenue_anchor_not_annual", "量化估值的 baseFactId 必须引用完整年度收入");
  }
  const diagnostics = [];
  const scenarios = [];
  for (const proposal of proposals) {
    const multiple = parseMultipleRange(proposal.multiple);
    if (!multiple) return valuationFail("valuation_multiple_invalid", `${proposal.scenario} 情景缺少可解析估值倍数`);
    const proposedRevenue = findScenarioRevenue(proposal, anchor);
    if (proposedRevenue.currency !== anchor.currency && proposedRevenue.currency !== "UNKNOWN" && anchor.currency !== "UNKNOWN") {
      diagnostics.push({
        code: "valuation_currency_conversion_rejected",
        scenario: proposal.scenario,
        message: `${proposal.scenario} 情景提出 ${proposedRevenue.currency} 收入，但事实锚点为 ${anchor.currency}；未提供汇率及日期，已沿用事实锚点币种。`
      });
    }
    const revenue = proposedRevenue.currency !== anchor.currency
      && proposedRevenue.currency !== "UNKNOWN"
      && anchor.currency !== "UNKNOWN"
      ? { ...anchor }
      : proposedRevenue;
    const interimFloor = findLatestCumulativeRevenueFact(researchDossier, revenue.year, revenue.currency);
    if (interimFloor && revenue.valueYi < interimFloor.valueYi) {
      return valuationFail(
        "valuation_forecast_below_realized_ytd",
        `${proposal.scenario} 情景 ${revenue.year} 年预测收入 ${revenue.valueYi} 亿元低于已实现累计收入 ${interimFloor.valueYi} 亿元`
      );
    }
    const impliedValue = {
      lowYi: roundMoney(revenue.valueYi * multiple.low),
      highYi: roundMoney(revenue.valueYi * multiple.high),
      currency: revenue.currency,
      unit: "yi"
    };
    const proposedValue = parseFirstMoney(proposal.impliedValue, { fallbackCurrency: revenue.currency });
    if (proposedValue && (proposedValue.currency !== impliedValue.currency || !sameMoney(proposedValue.valueYi, impliedValue.lowYi, impliedValue.highYi))) {
      diagnostics.push({
        code: "valuation_proposed_value_overridden",
        scenario: proposal.scenario,
        message: `${proposal.scenario} 情景自由文本隐含价值与收入乘倍数不一致，已使用程序计算结果。`
      });
    }
    scenarios.push({
      scenario: proposal.scenario,
      metric,
      revenue,
      interimFloor,
      remainingRevenueYi: interimFloor ? roundMoney(revenue.valueYi - interimFloor.valueYi) : null,
      multiple,
      impliedValue,
      assumptions: buildScenarioAssumptions(proposal, anchor, revenue),
      triggers: proposal.triggers,
      invalidators: proposal.invalidators
    });
  }
  const monotonicFailure = validateScenarioOrdering(scenarios);
  if (monotonicFailure) return valuationFail(monotonicFailure.code, monotonicFailure.message);
  return Result.ok({
    model: {
      version: currentContract ? 2 : 1,
      metric,
      currency: anchor.currency,
      factAnchor: anchor,
      scenarios
    },
    diagnostics
  });
}

function findLatestRevenueFact(dossier = {}, proposals = []) {
  const requestedFactIds = Number(dossier.version || 0) >= 5
    ? new Set(proposals.map((item) => item.baseFactId).filter(Boolean))
    : new Set();
  const ledgerFact = findLatestRevenueLedgerFact(dossier, requestedFactIds);
  if (ledgerFact) return ledgerFact;
  if (Array.isArray(dossier.facts) || Number(dossier.version || 0) >= 2) return null;
  const candidates = [];
  for (const claim of dossier.claims || []) {
    if (!/^(?:financial|finance|valuation)$/iu.test(String(claim?.category || ""))) continue;
    const page = positiveInteger(claim?.grounding?.page) || positiveInteger(claim?.prospectusPages?.[0]);
    for (const text of [claim?.grounding?.quote, claim?.prospectusQuote, claim?.statement]) {
      collectRevenueFacts(text, { page, source: "prospectus", periodType: "actual" }, candidates);
    }
  }
  if (!candidates.length) {
    for (const proposal of proposals) {
      collectRevenueFacts(proposal.assumptions.join("；"), { page: 0, source: "scenario", periodType: "actual" }, candidates);
    }
  }
  const pageFallback = (dossier.claims || [])
    .map((claim) => positiveInteger(claim?.grounding?.page) || positiveInteger(claim?.prospectusPages?.[0]))
    .find(Boolean);
  const actualCandidates = candidates.filter((item) => item.periodType === "actual");
  const selected = actualCandidates
    .sort((left, right) => right.year - left.year || right.valueYi - left.valueYi)[0];
  if (!selected || !(selected.page || pageFallback)) return null;
  return { ...selected, page: selected.page || pageFallback };
}

function findScenarioRevenue(proposal, anchor) {
  if (anchor.source === "fact_ledger") {
    const growthPercent = readScenarioGrowthPercent(proposal);
    const forecastYear = readForecastYear(proposal, anchor.year);
    if (growthPercent !== null && forecastYear > anchor.year) {
      return {
        ...anchor,
        year: forecastYear,
        periodType: "forecast",
        valueYi: roundMoney(anchor.valueYi * (1 + growthPercent / 100)),
        source: "fact_ledger_growth"
      };
    }
    return { ...anchor };
  }
  const candidates = [];
  collectRevenueFacts(proposal.assumptions.join("；"), {
    page: anchor.page,
    source: "scenario",
    periodType: "forecast",
    fallbackCurrency: anchor.currency
  }, candidates);
  const selected = candidates.sort((left, right) => right.year - left.year || right.valueYi - left.valueYi)[0];
  if (!selected) return { ...anchor };
  if (selected.periodType === "actual" && selected.year <= anchor.year) return { ...anchor };
  return {
    ...selected,
    periodType: selected.year > anchor.year || selected.periodType === "forecast" ? "forecast" : "actual",
    currency: selected.currency === "UNKNOWN" ? anchor.currency : selected.currency
  };
}

function collectRevenueFacts(value, defaults = {}, output = []) {
  const text = singleLine(value);
  if (!/收入/u.test(text)) return output;
  for (const moneyMatch of text.matchAll(MONEY_PATTERN)) {
    const prefix = text.slice(Math.max(0, moneyMatch.index - 80), moneyMatch.index);
    const yearMatches = Array.from(prefix.matchAll(/(20\d{2})(?:年|A|E|F)?/giu));
    const year = Number(yearMatches.at(-1)?.[1] || 0);
    if (!year) continue;
    const valueYi = moneyToYi(moneyMatch[2], moneyMatch[3]);
    if (!(valueYi > 0)) continue;
    const nearby = text.slice(Math.max(0, moneyMatch.index - 40), moneyMatch.index + moneyMatch[0].length + 20);
    const pageMatch = /(?:Page|第)\s*(\d+)\s*页?/iu.exec(nearby) || /(?:Page|第)\s*(\d+)\s*页?/iu.exec(text);
    const periodType = /20\d{2}A/iu.test(nearby)
      ? "actual"
      : /预计|预测|估计|假设|20\d{2}[EF]/iu.test(nearby)
        ? "forecast"
        : defaults.periodType || "actual";
    output.push({
      year,
      periodType,
      valueYi: roundMoney(valueYi),
      currency: normalizeCurrency(moneyMatch[1] || moneyMatch[4] || defaults.fallbackCurrency),
      unit: "yi",
      page: positiveInteger(pageMatch?.[1]) || positiveInteger(defaults.page),
      source: defaults.source || "unknown"
    });
  }
  return output;
}

function parseFirstMoney(value, { fallbackCurrency = "UNKNOWN" } = {}) {
  MONEY_PATTERN.lastIndex = 0;
  const match = MONEY_PATTERN.exec(String(value || ""));
  MONEY_PATTERN.lastIndex = 0;
  if (!match) return null;
  const valueYi = moneyToYi(match[2], match[3]);
  if (!(valueYi > 0)) return null;
  return {
    valueYi: roundMoney(valueYi),
    currency: normalizeCurrency(match[1] || match[4] || fallbackCurrency),
    unit: "yi"
  };
}

function normalizeScenarioProposals(values) {
  const byScenario = new Map((Array.isArray(values) ? values : []).map((item) => [singleLine(item?.scenario).toLowerCase(), item]));
  return SCENARIOS.map((scenario) => byScenario.get(scenario)).filter(Boolean).map((item) => ({
    scenario: singleLine(item.scenario).toLowerCase(),
    metric: singleLine(item.metric),
    baseFactId: singleLine(item.baseFactId),
    forecastPeriod: singleLine(item.forecastPeriod),
    revenueGrowthPercent: normalizeOptionalNumber(item.revenueGrowthPercent),
    multipleBasisIds: (Array.isArray(item.multipleBasisIds) ? item.multipleBasisIds : []).map(singleLine).filter(Boolean),
    assumptions: (item.assumptions || []).map(singleLine).filter(Boolean),
    multiple: singleLine(item.multiple),
    impliedValue: singleLine(item.impliedValue),
    triggers: (item.triggers || []).map(singleLine).filter(Boolean),
    invalidators: (item.invalidators || []).map(singleLine).filter(Boolean)
  }));
}

function findLatestRevenueLedgerFact(dossier = {}, requestedFactIds = new Set()) {
  const candidates = revenueLedgerCandidates(dossier)
    .filter((item) => !requestedFactIds.size || requestedFactIds.has(item.fact.id))
    .sort((left, right) => Number(right.annual) - Number(left.annual)
      || right.year - left.year
      || right.scopeRank - left.scopeRank);
  const selected = candidates[0];
  if (!selected) return null;
  return revenueFactAnchor(selected);
}

function findLatestCumulativeRevenueFact(dossier = {}, year = 0, currency = "UNKNOWN") {
  const candidates = revenueLedgerCandidates(dossier)
    .filter((item) => item.year === year
      && item.cumulativeInterim
      && (currency === "UNKNOWN" || item.fact.amount.currency === currency))
    .sort((left, right) => right.periodRank - left.periodRank || right.scopeRank - left.scopeRank);
  return candidates[0] ? revenueFactAnchor(candidates[0]) : null;
}

function revenueLedgerCandidates(dossier = {}) {
  const ledger = {
    facts: Array.isArray(dossier.facts) ? dossier.facts : [],
    relations: Array.isArray(dossier.factLedger?.relations) ? dossier.factLedger.relations : []
  };
  const scopePriority = { consolidated: 2, company: 1 };
  return ledger.facts
    .filter((fact) => fact?.predicate === "revenue"
      && ["consolidated", "company"].includes(fact?.scope)
      && fact?.amount?.normalizedUnit === "hundred_million"
      && Number(fact.amount.normalized) > 0
      && isAuthoritativeFact(fact, ledger))
    .map((fact) => {
      const year = Number(String(fact.period || "").match(/20\d{2}/u)?.[0] || 0);
      const annual = /(?:^|-)FY$/iu.test(String(fact.period || ""));
      const periodRank = cumulativePeriodRank(fact.period);
      return {
        fact,
        year,
        annual,
        cumulativeInterim: periodRank > 0,
        periodRank,
        scopeRank: scopePriority[fact.scope] ?? 0
      };
    })
    .filter((item) => item.year);
}

function revenueFactAnchor(item) {
  const selected = item.fact;
  return {
    factId: selected.id,
    predicate: selected.predicate,
    period: selected.period,
    scope: selected.scope,
    year: item.year,
    periodType: item.annual ? "actual" : "interim",
    valueYi: Number(selected.amount.normalized),
    currency: selected.amount.currency || "UNKNOWN",
    unit: "yi",
    page: positiveInteger(selected.page),
    source: "fact_ledger"
  };
}

function cumulativePeriodRank(period = "") {
  const normalized = singleLine(period).toUpperCase();
  if (/(?:^|-)Q1$/u.test(normalized)) return 1;
  if (/(?:^|-)(?:H1|HY|6M|YTD-H1)$/u.test(normalized)) return 2;
  if (/(?:^|-)(?:9M|YTD-Q3)$/u.test(normalized)) return 3;
  if (/(?:^|-)YTD$/u.test(normalized)) return 1;
  return 0;
}

function validateScenarioOrdering(scenarios = []) {
  for (let index = 1; index < scenarios.length; index += 1) {
    const previous = scenarios[index - 1];
    const current = scenarios[index];
    if (current.revenue.valueYi < previous.revenue.valueYi) {
      return { code: "valuation_revenue_not_monotonic", message: "Bear/Base/Bull 预测收入必须单调不降" };
    }
    const previousMidpoint = (previous.multiple.low + previous.multiple.high) / 2;
    const currentMidpoint = (current.multiple.low + current.multiple.high) / 2;
    if (currentMidpoint < previousMidpoint) {
      return { code: "valuation_multiple_not_monotonic", message: "Bear/Base/Bull 估值倍数必须单调不降" };
    }
    if (current.impliedValue.lowYi < previous.impliedValue.lowYi
      || current.impliedValue.highYi < previous.impliedValue.highYi) {
      return { code: "valuation_value_not_monotonic", message: "Bear/Base/Bull 隐含价值必须单调不降" };
    }
  }
  return null;
}

function valuationFail(code, message) {
  return Result.fail(message, { code });
}

function readScenarioGrowthPercent(proposal = {}) {
  if (Number.isFinite(proposal.revenueGrowthPercent)) return proposal.revenueGrowthPercent;
  const text = proposal.assumptions.join("；");
  const generic = /(?:收入)?(?:同比)?(增长|增速|上升|下降|下滑)\s*(-?\d+(?:\.\d+)?)\s*%/iu.exec(text);
  const rawValue = Number(generic?.[2]);
  const value = /下降|下滑/u.test(generic?.[1] || "") && rawValue > 0 ? -rawValue : rawValue;
  return Number.isFinite(value) && value > -100 && value < 1000 ? value : null;
}

function readForecastYear(proposal = {}, anchorYear = 0) {
  const explicit = Number(String(proposal.forecastPeriod || "").match(/20\d{2}/u)?.[0] || 0);
  if (explicit) return explicit;
  const textYear = Number(proposal.assumptions.join("；").match(/20\d{2}(?=\s*(?:年|E|F))/iu)?.[0] || 0);
  return textYear > anchorYear ? textYear : anchorYear + 1;
}

function buildScenarioAssumptions(proposal, anchor, revenue) {
  if (anchor.source !== "fact_ledger") return proposal.assumptions;
  const growthPercent = readScenarioGrowthPercent(proposal);
  const anchorText = `${anchor.period || `${anchor.year}年`}权威收入${anchor.valueYi}亿元${currencyLabel(anchor.currency)}（Page ${anchor.page}）`;
  if (growthPercent === null || revenue.periodType !== "forecast") return [anchorText];
  return [`${anchorText}；${revenue.year}E收入按${growthPercent}%增长率由程序计算为${revenue.valueYi}亿元${currencyLabel(anchor.currency)}`];
}

function currencyLabel(currency) {
  if (currency === "CNY") return "人民币";
  if (currency === "HKD") return "港元";
  if (currency === "USD") return "美元";
  return "";
}

function normalizeOptionalNumber(value) {
  if (value === "" || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeCurrency(value) {
  const currency = singleLine(value).toUpperCase();
  if (["人民币", "RMB", "CNY"].includes(currency)) return "CNY";
  if (["港元", "港币", "HKD"].includes(currency)) return "HKD";
  if (["美元", "美金", "USD"].includes(currency)) return "USD";
  return "UNKNOWN";
}

function moneyToYi(value, unit) {
  const amount = Number(String(value || "").replace(/,/gu, ""));
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (/百萬|百万/u.test(unit)) return amount / 100;
  if (/萬|万/u.test(unit)) return amount / 10000;
  return amount;
}

function sameMoney(proposed, low, high) {
  const tolerance = Math.max(0.01, Math.abs(low) * 0.005, Math.abs(high) * 0.005);
  return Math.abs(proposed - low) <= tolerance || Math.abs(proposed - high) <= tolerance;
}

function roundMoney(value) {
  return Number(Number(value).toFixed(6));
}

function positiveInteger(value) {
  const number = Number(value || 0);
  return Number.isInteger(number) && number > 0 ? number : 0;
}

module.exports = {
  SCENARIOS,
  buildProspectusValuationModel,
  collectRevenueFacts,
  findLatestRevenueFact,
  findLatestCumulativeRevenueFact,
  findLatestRevenueLedgerFact,
  moneyToYi,
  normalizeCurrency,
  normalizeMetric,
  parseFirstMoney,
  parseMultipleRange
};
