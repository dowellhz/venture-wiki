"use strict";

const CURRENCY_PATTERNS = Object.freeze([
  { currency: "USD", pattern: /(?:US\$|\$|USD|US dollars?|美元|美金)/i },
  { currency: "CNY", pattern: /(?:CNY|RMB|人民币|(?:^|[\d万亿])元)/i },
  { currency: "HKD", pattern: /(?:HKD|港元|港币)/i },
  { currency: "EUR", pattern: /(?:EUR|€|欧元)/i },
  { currency: "GBP", pattern: /(?:GBP|£|英镑)/i },
  { currency: "KRW", pattern: /(?:KRW|₩|韩元|\bwon\b)/i },
  { currency: "JPY", pattern: /(?:JPY|日元|円)/i }
]);

function normalizeFundingAmount(value = "") {
  const raw = cleanFundingValue(value);
  if (!raw) return { raw: "", currency: "", currencyStatus: "empty", normalizedValue: "" };
  const currency = CURRENCY_PATTERNS.find((item) => item.pattern.test(raw))?.currency || "";
  const hasNumericAmount = /\d|(?:数十|数百|数千|数万|数亿)/.test(raw);
  return {
    raw,
    currency,
    currencyStatus: currency ? "known" : hasNumericAmount ? "missing" : "not_monetary",
    normalizedValue: currency ? normalizeCurrencyAmount(raw, currency) : ""
  };
}

function normalizeCurrencyAmount(value, currency) {
  const text = String(value || "");
  const chinese = text.match(/([0-9]+(?:\.[0-9]+)?)\s*(亿|万)/);
  if (chinese) {
    const multiplier = chinese[2] === "亿" ? 100_000_000 : 10_000;
    return `${currency}:${Math.round(Number(chinese[1]) * multiplier)}`;
  }
  const english = text.match(/([0-9][0-9,.]*)\s*(billion|bn|b|million|mn|m|thousand|k)?/i);
  if (english) {
    const number = Number(english[1].replace(/,/g, ""));
    const unit = String(english[2] || "").toLowerCase();
    const multiplier = /^(?:billion|bn|b)$/.test(unit)
      ? 1_000_000_000
      : /^(?:million|mn|m)$/.test(unit)
        ? 1_000_000
        : /^(?:thousand|k)$/.test(unit)
          ? 1_000
          : 1;
    if (Number.isFinite(number)) return `${currency}:${Math.round(number * multiplier)}`;
  }
  return "";
}

function cleanFundingValue(value = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return !text || /^(?:未披露|暂无|未知|不详|N\/A|NA|-|—)$/i.test(text) ? "" : text;
}

module.exports = {
  cleanFundingValue,
  normalizeFundingAmount
};
