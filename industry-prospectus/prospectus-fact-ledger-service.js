"use strict";

const {
  clipDocumentText,
  hashDocumentValue,
  singleLine
} = require("../shared/document-analysis-utils.js");
const { normalizeGroundingText } = require("./prospectus-fact-audit-grounding-service.js");

const FINANCIAL_FACT_PREDICATES = new Set([
  "revenue",
  "gross_profit",
  "operating_profit",
  "profit_before_tax",
  "income_tax_expense",
  "net_profit",
  "net_profit_attributable_to_owners",
  "operating_cash_flow",
  "cash_and_cash_equivalents",
  "accounts_receivable",
  "inventory",
  "total_debt",
  "customer_share"
]);

const MONEY_UNIT_MULTIPLIERS = Object.freeze({
  yuan: 1n,
  thousand: 1_000n,
  million: 1_000_000n,
  hundred_million: 100_000_000n
});

function normalizeProspectusFactLedger(values = [], pages = []) {
  const pageByNumber = new Map((Array.isArray(pages) ? pages : []).map((page) => [Number(page?.page), page]));
  const diagnostics = [];
  const facts = [];
  const seen = new Set();
  const seenIds = new Set();
  for (const value of Array.isArray(values) ? values : []) {
    const normalized = normalizeFact(value, pageByNumber);
    if (!normalized.ok) {
      diagnostics.push({
        code: normalized.code,
        message: normalized.message,
        predicate: singleLine(value?.predicate),
        period: singleLine(value?.period),
        page: Number(value?.page || 0)
      });
      continue;
    }
    if (normalized.diagnostic) diagnostics.push(normalized.diagnostic);
    const key = [normalized.fact.predicate, normalized.fact.period, normalized.fact.scope, normalized.fact.amount.currency, normalized.fact.page].join(":");
    if (seen.has(key)) continue;
    if (seenIds.has(normalized.fact.id)) {
      diagnostics.push({
        code: "fact_id_duplicate",
        message: "权威事实账本拒绝重复 fact id",
        predicate: normalized.fact.predicate,
        period: normalized.fact.period,
        page: normalized.fact.page
      });
      continue;
    }
    seen.add(key);
    seenIds.add(normalized.fact.id);
    facts.push(normalized.fact);
  }
  const relations = buildAccountingRelations(facts);
  return {
    version: 1,
    facts: facts.slice(0, 80),
    relations,
    diagnostics: diagnostics.slice(0, 40)
  };
}

function createProspectusFactLedgerService() {
  return {
    normalizeFacts: normalizeProspectusFactLedger
  };
}

function normalizeFact(value = {}, pageByNumber = new Map()) {
  const domain = singleLine(value.domain || "financial").toLowerCase();
  const predicate = singleLine(value.predicate).toLowerCase();
  const period = singleLine(value.period).slice(0, 80);
  const requestedScope = enumValue(String(value.scope || "").toLowerCase(), ["consolidated", "parent_attributable", "company", "segment", "unknown"], "unknown");
  const page = Number(value.page || 0);
  const quote = clipDocumentText(value.quote || "", 1200);
  if (domain !== "financial" || !FINANCIAL_FACT_PREDICATES.has(predicate)) {
    return invalid("fact_predicate_unsupported", "事实类型不在首期财务事实白名单内");
  }
  if (!period) return invalid("fact_period_missing", "财务事实缺少期间");
  const sourcePage = pageByNumber.get(page);
  if (!sourcePage || !quote || !normalizeGroundingText(sourcePage.text).includes(normalizeGroundingText(quote))) {
    return invalid("fact_quote_ungrounded", "财务事实未能逐字定位到指定招股书页");
  }
  const amount = normalizeFactAmount(value.amount);
  if (!amount) return invalid("fact_amount_invalid", "财务事实金额或单位不可计算");
  const scopeResult = normalizeRevenueScope({
    predicate,
    requestedScope,
    quote
  });
  const scope = scopeResult.scope;
  const id = normalizeFactId(value.id) || hashDocumentValue(
    `${predicate}:${period}:${scope}:${amount.currency}:${amount.raw}:${amount.unit}:${page}`,
    "prospectus_fact"
  );
  const normalized = {
    ok: true,
    fact: {
      id,
      domain,
      predicate,
      period,
      scope,
      amount,
      page,
      quote,
      status: "verified"
    }
  };
  if (scopeResult.downgraded) {
    normalized.diagnostic = {
      code: "revenue_scope_downgraded",
      message: "收入引文同时披露多个业务分项，已从公司总收入口径降级为分部口径，禁止用于整体估值。",
      predicate,
      period,
      page
    };
  }
  return normalized;
}

function normalizeRevenueScope({ predicate, requestedScope, quote }) {
  if (predicate !== "revenue" || !["consolidated", "company"].includes(requestedScope)) {
    return { scope: requestedScope, downgraded: false };
  }
  const normalizedQuote = singleLine(quote);
  const revenueMentions = normalizedQuote.match(/(?:收入|收益)/gu) || [];
  const hasMultipleAmounts = (normalizedQuote.match(/\d[\d,.]*\s*(?:百萬元|百万元|億元|亿元|億|亿|萬元|万元|元)/gu) || []).length > 1;
  const hasComponentLanguage = /(?:分部|分项|业务线|業務線|产品线|產品線|数据中心|數據中心|电信|電信|分别|分別)/u.test(normalizedQuote);
  const hasExplicitTotal = /(?:总收入|總收入|收入合计|收入合計|总收益|總收益|收益合计|收益合計)/u.test(normalizedQuote);
  if (revenueMentions.length > 1 && hasMultipleAmounts && hasComponentLanguage && !hasExplicitTotal) {
    return { scope: "segment", downgraded: true };
  }
  return { scope: requestedScope, downgraded: false };
}

function normalizeFactAmount(value = {}) {
  const raw = normalizeDecimal(value?.raw);
  const unit = enumValue(String(value?.unit || "").toLowerCase(), ["yuan", "thousand", "million", "hundred_million", "percent"], "");
  if (!raw || !unit) return null;
  if (unit === "percent") {
    return {
      raw,
      unit,
      currency: "",
      normalized: trimDecimal(raw),
      normalizedUnit: "percent",
      display: `${trimDecimal(raw)}%`
    };
  }
  const currency = enumValue(String(value?.currency || "").toUpperCase(), ["CNY", "HKD", "USD"], "");
  if (!currency) return null;
  const scaledYuan = decimalToScaledInteger(raw, MONEY_UNIT_MULTIPLIERS[unit]);
  if (scaledYuan === null) return null;
  const normalized = scaledIntegerToDecimal(scaledYuan, 100_000_000n);
  return {
    raw,
    unit,
    currency,
    normalized,
    normalizedUnit: "hundred_million",
    display: `${normalized}亿元${formatCurrency(currency)}`,
    baseAmount: scaledIntegerToDecimal(scaledYuan, 1n)
  };
}

function buildAccountingRelations(facts = []) {
  const groups = new Map();
  for (const fact of facts) {
    if (!["profit_before_tax", "income_tax_expense", "net_profit"].includes(fact.predicate)) continue;
    const key = [fact.period, fact.scope, fact.amount.currency].join(":");
    const group = groups.get(key) || {};
    group[fact.predicate] = fact;
    groups.set(key, group);
  }
  const relations = [];
  for (const group of groups.values()) {
    const beforeTax = group.profit_before_tax;
    const tax = group.income_tax_expense;
    const net = group.net_profit;
    if (!beforeTax || !tax || !net) continue;
    const expected = amountToScaledInteger(beforeTax.amount) - amountToScaledInteger(tax.amount);
    const actual = amountToScaledInteger(net.amount);
    const difference = expected - actual;
    const tolerance = 1_000n * 1_000_000n;
    relations.push({
      type: "profit_before_tax_minus_income_tax_equals_net_profit",
      period: net.period,
      scope: net.scope,
      currency: net.amount.currency,
      factIds: [beforeTax.id, tax.id, net.id],
      status: absoluteBigInt(difference) <= tolerance ? "balanced" : "conflicted",
      difference: scaledIntegerToDecimal(difference, 100_000_000n)
    });
  }
  return relations;
}

function isAuthoritativeFact(fact = {}, ledger = {}) {
  if (fact.status !== "verified") return false;
  return !(ledger.relations || []).some((relation) => relation.status === "conflicted" && (relation.factIds || []).includes(fact.id));
}

function normalizeFactId(value) {
  return singleLine(value).toLowerCase().replace(/[^a-z0-9_:-]+/g, "_").slice(0, 120);
}

function decimalToScaledInteger(raw, multiplier) {
  const match = String(raw).match(/^(-?)(\d+)(?:\.(\d{1,6}))?$/u);
  if (!match) return null;
  const fraction = String(match[3] || "").padEnd(6, "0");
  const scaled = (BigInt(match[2]) * 1_000_000n + BigInt(fraction || "0")) * multiplier;
  return match[1] ? -scaled : scaled;
}

function amountToScaledInteger(amount = {}) {
  return decimalToScaledInteger(amount.raw, MONEY_UNIT_MULTIPLIERS[amount.unit] || 1n);
}

function scaledIntegerToDecimal(scaledValue, divisor) {
  const negative = scaledValue < 0n;
  const absolute = absoluteBigInt(scaledValue);
  const denominator = divisor * 1_000_000n;
  const integer = absolute / denominator;
  const remainder = absolute % denominator;
  const fraction = ((remainder * 1_000_000n) / denominator).toString().padStart(6, "0").replace(/0+$/u, "");
  return `${negative ? "-" : ""}${integer}${fraction ? `.${fraction}` : ""}`;
}

function normalizeDecimal(value) {
  const normalized = singleLine(value).replace(/,/gu, "");
  return /^-?\d+(?:\.\d{1,6})?$/u.test(normalized) ? normalized : "";
}

function trimDecimal(value) {
  return String(value).replace(/(\.\d*?[1-9])0+$/u, "$1").replace(/\.0+$/u, "");
}

function formatCurrency(currency) {
  if (currency === "CNY") return "人民币";
  if (currency === "HKD") return "港元";
  if (currency === "USD") return "美元";
  return "";
}

function enumValue(value, allowed, fallback) {
  const normalized = singleLine(value);
  return allowed.includes(normalized) ? normalized : fallback;
}

function invalid(code, message) {
  return { ok: false, code, message };
}

function absoluteBigInt(value) {
  return value < 0n ? -value : value;
}

module.exports = {
  FINANCIAL_FACT_PREDICATES,
  buildAccountingRelations,
  createProspectusFactLedgerService,
  isAuthoritativeFact,
  normalizeFactAmount,
  normalizeProspectusFactLedger,
  scaledIntegerToDecimal
};
