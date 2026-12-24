"use strict";

const { singleLine } = require("../shared/document-analysis-utils.js");
const { isAuthoritativeFact } = require("./prospectus-fact-ledger-service.js");

function reconcileFactAuditFinding(finding = {}, { draftReport = "", researchDossier = {} } = {}) {
  const factIds = normalizeFactIds(finding.factIds);
  const reportedValue = String(finding.reportedValue || "").trim();
  const reportMatch = String(finding.reportMatch || "").trim();
  if (factIds.length !== 1 || !reportedValue || !reportMatch) return { factIds, reportedValue, patch: null };
  if (!String(draftReport || "").includes(reportMatch) || !reportMatch.includes(reportedValue)) {
    return { factIds, reportedValue, patch: null };
  }
  const ledger = {
    facts: researchDossier.facts || [],
    relations: researchDossier.factLedger?.relations || []
  };
  const fact = ledger.facts.find((item) => item.id === factIds[0]);
  if (!fact || !isAuthoritativeFact(fact, ledger)) return { factIds, reportedValue, patch: null };
  if (!isSafeScalarFactPatch(finding, fact)) return { factIds, reportedValue, patch: null };
  const canonicalValue = formatCanonicalReplacement(fact, reportedValue);
  if (!canonicalValue || canonicalValue === reportedValue) return { factIds, reportedValue, patch: null };
  return {
    factIds,
    reportedValue,
    patch: {
      action: "replace",
      match: reportMatch,
      replacement: reportMatch.replace(reportedValue, canonicalValue),
      factId: fact.id
    }
  };
}

function isSafeScalarFactPatch(finding = {}, fact = {}) {
  const reportedValue = String(finding.reportedValue || "");
  const context = `${finding.reportMatch || ""}\n${reportedValue}`;
  if (singleLine(finding.category).toLowerCase() === "valuation") return false;
  if (/-?\d[\d,]*(?:\.\d+)?\s*(?:-|–|—|至|到|~|～)\s*-?\d[\d,]*(?:\.\d+)?\s*(?:%|亿|億元|亿元)/u.test(reportedValue)) return false;
  const valuePattern = fact.amount?.normalizedUnit === "percent"
    ? /-?\d[\d,]*(?:\.\d+)?\s*%/gu
    : /-?\d[\d,]*(?:\.\d+)?\s*(?:亿|億元|亿元)/gu;
  if ((reportedValue.match(valuePattern) || []).length !== 1) return false;
  if (!predicateMatchesContext(fact.predicate, context)) return false;
  const year = String(fact.period || "").match(/20\d{2}/u)?.[0];
  if (year && !context.includes(year)) return false;
  const quarter = String(fact.period || "").match(/Q([1-4])/iu)?.[1];
  const quarterEnd = { 1: "3月31日", 2: "6月30日", 3: "9月30日", 4: "12月31日" }[quarter];
  if (quarter && !new RegExp(`Q${quarter}|第${quarter}季度|${quarterEnd}`, "iu").test(context)) return false;
  if (fact.scope === "parent_attributable" && !/(归母|歸母|归属于|歸屬於|拥有人|擁有人)/u.test(context)) return false;
  return true;
}

function predicateMatchesContext(predicate = "", value = "") {
  const aliases = {
    revenue: /收入|收益/u,
    gross_profit: /毛利/u,
    operating_profit: /经营利润|經營利潤|营业利润|營業利潤/u,
    profit_before_tax: /税前利润|稅前利潤|除税前利润|除稅前利潤/u,
    income_tax_expense: /所得税|所得稅|税项|稅項/u,
    net_profit: /净利润|淨利潤|期内利润|期內利潤/u,
    net_profit_attributable_to_owners: /归母净利润|歸母淨利潤|拥有人应占利润|擁有人應佔利潤/u,
    operating_cash_flow: /经营活动现金流|經營活動現金流/u,
    cash_and_cash_equivalents: /现金及现金等价物|現金及現金等價物/u,
    accounts_receivable: /应收账款|應收賬款|贸易应收款|貿易應收款/u,
    inventory: /存货|存貨/u,
    total_debt: /总债务|總債務|借款/u,
    customer_share: /客户.*(?:占比|比例)|客戶.*(?:佔比|比例)/u
  };
  const matcher = aliases[predicate];
  if (!matcher?.test(String(value))) return false;
  return predicate !== "net_profit" || !/税前利润|稅前利潤|除税前利润|除稅前利潤/u.test(String(value));
}

function createProspectusReportFactReconciliationService() {
  return {
    reconcileFinding: reconcileFactAuditFinding
  };
}

function formatCanonicalReplacement(fact = {}, reportedValue = "") {
  const amount = fact.amount || {};
  if (amount.normalizedUnit === "percent") {
    return replaceMetricValue(reportedValue, /-?\d[\d,]*(?:\.\d+)?(?=\s*%)/u, amount.normalized, decimalPlaces(reportedValue));
  }
  if (amount.normalizedUnit !== "hundred_million") return "";
  if (!currencyMatchesReportedValue(amount.currency, reportedValue)) return "";
  const precision = Math.max(3, decimalPlaces(reportedValue));
  return replaceMetricValue(
    reportedValue,
    /-?\d[\d,]*(?:\.\d+)?(?=\s*(?:亿|億元|亿元))/u,
    amount.normalized,
    Math.min(5, precision)
  );
}

function replaceMetricValue(value, pattern, normalized, precision) {
  const source = String(value);
  if (!pattern.test(source)) return "";
  return source.replace(pattern, roundDecimal(normalized, precision));
}

function currencyMatchesReportedValue(currency, value) {
  const source = String(value);
  if (/港元|港币|港幣|HKD/iu.test(source)) return currency === "HKD";
  if (/美元|美金|USD/iu.test(source)) return currency === "USD";
  if (/人民币|人民幣|RMB|CNY/iu.test(source)) return currency === "CNY";
  return true;
}

function decimalPlaces(value) {
  const match = String(value).match(/-?\d[\d,]*(?:\.(\d+))?/u);
  return match?.[1]?.length || 0;
}

function roundDecimal(value, precision) {
  const match = String(value).match(/^(-?)(\d+)(?:\.(\d+))?$/u);
  if (!match) return "";
  const digits = Math.max(0, precision);
  const fraction = String(match[3] || "");
  const scale = 10n ** BigInt(digits);
  let rounded = BigInt(match[2]) * scale + BigInt(fraction.slice(0, digits).padEnd(digits, "0") || "0");
  if (Number(fraction[digits] || 0) >= 5) rounded += 1n;
  const integer = rounded / scale;
  const remainder = digits ? (rounded % scale).toString().padStart(digits, "0").replace(/0+$/u, "") : "";
  return `${match[1] ? "-" : ""}${integer}${remainder ? `.${remainder}` : ""}`;
}

function normalizeFactIds(value) {
  return Array.from(new Set((Array.isArray(value) ? value : [])
    .map((item) => singleLine(item).toLowerCase())
    .filter(Boolean))).slice(0, 4);
}

module.exports = {
  createProspectusReportFactReconciliationService,
  decimalPlaces,
  formatCanonicalReplacement,
  isSafeScalarFactPatch,
  reconcileFactAuditFinding,
  roundDecimal
};
