"use strict";

const { cleanText } = require("./common-utils.js");

function parseFinancingAmountCny(amount = "") {
  const text = cleanText(amount).replace(/,/g, "");
  if (!text || /未披露|unknown|undisclosed/i.test(text)) return 0;
  const candidates = [
    ...parseKrwAmountCandidates(text),
    ...parseJpyAmountCandidates(text),
    ...parseEurAmountCandidates(text),
    ...parseGbpAmountCandidates(text),
    ...parseUsdAmountCandidates(text),
    ...parseCadAmountCandidates(text),
    ...parseCnyAmountCandidates(text),
    parseVagueAmountCny(text)
  ].filter((value) => Number.isFinite(value) && value > 0);
  return candidates.length ? Math.max(...candidates) : 0;
}

function parseUsdAmountCandidates(text = "") {
  const candidates = [];
  collectCurrencyMatches(text, /(?:\$|USD\s*)\s*([0-9]+(?:\.[0-9]+)?)\s*(billion|million|thousand|B|M|K)?/gi, (match) => {
    if (isPrefixedDollarCurrency(text, match) || isValuationAmountMatch(text, match)) return;
    candidates.push(toUsdCny(match[1], match[2]));
  });
  collectCurrencyMatches(text, /([0-9]+(?:\.[0-9]+)?)\s*(billion|million|thousand|B|M|K)\s*(?:USD|美元|美金)?/gi, (match) => {
    if (isExplicitNonUsdContext(text, match) || isValuationAmountMatch(text, match)) return;
    candidates.push(toUsdCny(match[1], match[2]));
  });
  collectCurrencyMatches(text, /([0-9]+(?:\.[0-9]+)?)\s*(亿|万)?\s*(?:美元|美金)/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toUsdCny(match[1], match[2]));
  });
  return candidates;
}

function parseKrwAmountCandidates(text = "") {
  const candidates = [];
  collectCurrencyMatches(text, /(?:₩|KRW\s*)\s*([0-9]+(?:\.[0-9]+)?)\s*(billion|million|thousand|B|M|K)?/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toKrwCny(match[1], match[2]));
  });
  collectCurrencyMatches(text, /([0-9]+(?:\.[0-9]+)?)\s*(billion|million|thousand|B|M|K)?\s*(?:won|KRW|韩元|韓元)/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toKrwCny(match[1], match[2]));
  });
  collectCurrencyMatches(text, /([0-9]+(?:\.[0-9]+)?)\s*(亿|万)?\s*(?:韩元|韓元)/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toKrwCny(match[1], match[2]));
  });
  return candidates;
}

function parseJpyAmountCandidates(text = "") {
  const candidates = [];
  collectCurrencyMatches(text, /(?:JP¥|JPY\s*)\s*([0-9]+(?:\.[0-9]+)?)\s*(billion|million|thousand|B|M|K)?/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toJpyCny(match[1], match[2]));
  });
  collectCurrencyMatches(text, /([0-9]+(?:\.[0-9]+)?)\s*(billion|million|thousand|B|M|K)?\s*(?:yen|JPY|日元|日圓)/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toJpyCny(match[1], match[2]));
  });
  collectCurrencyMatches(text, /([0-9]+(?:\.[0-9]+)?)\s*(亿|万)?\s*(?:日元|日圓)/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toJpyCny(match[1], match[2]));
  });
  return candidates;
}

function parseEurAmountCandidates(text = "") {
  const candidates = [];
  collectCurrencyMatches(text, /(?:€|EUR\s*)\s*([0-9]+(?:\.[0-9]+)?)\s*(billion|million|thousand|B|M|K)?/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toEurCny(match[1], match[2]));
  });
  collectCurrencyMatches(text, /([0-9]+(?:\.[0-9]+)?)\s*(billion|million|thousand|B|M|K)?\s*(?:euros?|EUR|欧元|歐元)/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toEurCny(match[1], match[2]));
  });
  collectCurrencyMatches(text, /([0-9]+(?:\.[0-9]+)?)\s*(亿|万)?\s*(?:欧元|歐元)/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toEurCny(match[1], match[2]));
  });
  return candidates;
}

function parseGbpAmountCandidates(text = "") {
  const candidates = [];
  collectCurrencyMatches(text, /(?:£|GBP\s*)\s*([0-9]+(?:\.[0-9]+)?)\s*(billion|million|thousand|B|M|K)?/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toGbpCny(match[1], match[2]));
  });
  collectCurrencyMatches(text, /([0-9]+(?:\.[0-9]+)?)\s*(billion|million|thousand|B|M|K)?\s*(?:pounds?|GBP|英镑|英鎊)/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toGbpCny(match[1], match[2]));
  });
  collectCurrencyMatches(text, /([0-9]+(?:\.[0-9]+)?)\s*(亿|万)?\s*(?:英镑|英鎊)/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toGbpCny(match[1], match[2]));
  });
  return candidates;
}

function parseCadAmountCandidates(text = "") {
  const candidates = [];
  collectCurrencyMatches(text, /(?:C\$|CAD\s*)\s*([0-9]+(?:\.[0-9]+)?)\s*(billion|million|thousand|B|M|K)?/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toCadCny(match[1], match[2]));
  });
  collectCurrencyMatches(text, /([0-9]+(?:\.[0-9]+)?)\s*(亿|万)?\s*(?:加元|CAD|C\$)/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toCadCny(match[1], match[2]));
  });
  return candidates;
}

function parseCnyAmountCandidates(text = "") {
  const candidates = [];
  collectCurrencyMatches(text, /([0-9]+(?:\.[0-9]+)?)\s*(亿|万)?\s*(?:人民币|元|RMB|CNY)/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toCny(match[1], match[2]));
  });
  collectCurrencyMatches(text, /([0-9]+(?:\.[0-9]+)?)\s*(亿|万)(?!\s*(?:美元|美金|加元|CAD|C\$|韩元|韓元|KRW|won|日元|日圓|JPY|欧元|歐元|EUR|英镑|英鎊|GBP))/gi, (match) => {
    if (isValuationAmountMatch(text, match)) return;
    candidates.push(toCny(match[1], match[2]));
  });
  return candidates;
}

function collectCurrencyMatches(text = "", pattern, onMatch) {
  for (const match of String(text || "").matchAll(pattern)) onMatch(match);
}

function toUsdCny(numberText = "", unitText = "") {
  const number = Number(numberText);
  if (!Number.isFinite(number)) return 0;
  const unit = String(unitText || "").toLowerCase();
  const usdValue = /b|billion/.test(unit)
    ? number * 1_000_000_000
    : /m|million/.test(unit)
      ? number * 1_000_000
      : /k|thousand/.test(unit)
        ? number * 1_000
        : unit === "亿"
          ? number * 100_000_000
          : unit === "万"
            ? number * 10_000
            : number;
  return usdValue * 7.2;
}

function toCadCny(numberText = "", unitText = "") {
  const number = Number(numberText);
  if (!Number.isFinite(number)) return 0;
  const unit = String(unitText || "").toLowerCase();
  const cadValue = /b|billion/.test(unit)
    ? number * 1_000_000_000
    : /m|million/.test(unit)
      ? number * 1_000_000
      : /k|thousand/.test(unit)
        ? number * 1_000
        : unit === "亿"
          ? number * 100_000_000
          : unit === "万"
            ? number * 10_000
            : number;
  return cadValue * 5.3;
}

function toKrwCny(numberText = "", unitText = "") {
  const number = Number(numberText);
  if (!Number.isFinite(number)) return 0;
  const unit = String(unitText || "").toLowerCase();
  const krwValue = /b|billion/.test(unit)
    ? number * 1_000_000_000
    : /m|million/.test(unit)
      ? number * 1_000_000
      : /k|thousand/.test(unit)
        ? number * 1_000
        : unit === "亿"
          ? number * 100_000_000
          : unit === "万"
            ? number * 10_000
            : number;
  return krwValue * 0.0052;
}

function toJpyCny(numberText = "", unitText = "") {
  return Math.round(toScaledCurrencyValue(numberText, unitText) * 0.048);
}

function toEurCny(numberText = "", unitText = "") {
  return Math.round(toScaledCurrencyValue(numberText, unitText) * 7.9);
}

function toGbpCny(numberText = "", unitText = "") {
  return Math.round(toScaledCurrencyValue(numberText, unitText) * 9.2);
}

function toScaledCurrencyValue(numberText = "", unitText = "") {
  const number = Number(numberText);
  if (!Number.isFinite(number)) return 0;
  const unit = String(unitText || "").toLowerCase();
  if (/b|billion/.test(unit)) return number * 1_000_000_000;
  if (/m|million/.test(unit)) return number * 1_000_000;
  if (/k|thousand/.test(unit)) return number * 1_000;
  if (unit === "亿") return number * 100_000_000;
  if (unit === "万") return number * 10_000;
  return number;
}

function toCny(numberText = "", unitText = "") {
  const number = Number(numberText);
  if (!Number.isFinite(number)) return 0;
  if (unitText === "亿") return number * 100_000_000;
  if (unitText === "万") return number * 10_000;
  return number;
}

function parseVagueAmountCny(text = "") {
  const compact = String(text || "").replace(/\s+/g, "");
  const multiplier = /美元|美金|USD|\$/i.test(compact) ? 7.2 : /加元|CAD|C\$/i.test(compact) ? 5.3 : 1;
  if (/数十亿(?:美元|美金)/i.test(compact)) return 20 * 100_000_000 * multiplier;
  if (/数亿(?:美元|美金)/i.test(compact)) return 2 * 100_000_000 * multiplier;
  if (/(?:超|过|近)?亿(?:美元|美金)|亿美元级/i.test(compact)) return 100_000_000 * multiplier;
  if (/数千万(?:美元|美金)|数千万USD/i.test(compact)) return 20_000_000 * multiplier;
  if (/(?:近)?千万(?:美元|美金)|千万(?:美元|美金)级|千万USD/i.test(compact)) return 10_000_000 * multiplier;
  if (/数百万(?:美元|美金)|数百万USD/i.test(compact)) return 2_000_000 * multiplier;
  if (/数十亿元|数十亿人民币|数十亿元人民币/.test(compact)) return 2_000_000_000;
  if (/数亿元|数亿人民币|数亿元人民币/.test(compact)) return 200_000_000;
  if (/(?:超|过|近)?亿元|亿元级|超亿人民币|过亿人民币/.test(compact)) return 100_000_000;
  if (/数千万元|数千万人民币|数千万元人民币/.test(compact)) return 20_000_000;
  if (/(?:近)?千万元|千万级|千万人民币|千万级人民币/.test(compact)) return 10_000_000;
  if (/数百万元|数百万人民币|数百万元人民币/.test(compact)) return 2_000_000;
  return 0;
}

function isExplicitNonUsdContext(text = "", match = []) {
  const end = Number(match.index || 0) + String(match[0] || "").length;
  const before = String(text || "").slice(Math.max(0, Number(match.index || 0) - 4), Number(match.index || 0));
  const after = String(text || "").slice(end, end + 16);
  return /(?:C\$|A\$|S\$|HK\$|NZ\$|€|£|¥)\s*$/iu.test(before)
    || /^\s*(?:won|KRW|韩元|韓元|yen|JPY|日元|日圓|euros?|EUR|欧元|歐元|pounds?|GBP|英镑|英鎊|CAD|加元)/iu.test(after);
}

function isPrefixedDollarCurrency(text = "", match = []) {
  if (!String(match[0] || "").startsWith("$")) return false;
  const before = String(text || "").slice(Math.max(0, Number(match.index || 0) - 2), Number(match.index || 0));
  return /(?:C|A|S|HK|NZ)$/iu.test(before);
}

function isValuationAmountMatch(text = "", match = []) {
  const start = Number(match.index || 0);
  const end = start + String(match[0] || "").length;
  const before = String(text || "").slice(Math.max(0, start - 28), start);
  const after = String(text || "").slice(end, end + 36);
  return /(?:valuation|valued\s+at|估值)\s*(?:为|达|达到|约|of|at)?\s*$/iu.test(before)
    || /^\s*[(（,:：-]*\s*(?:pre[\s-]*money|post[\s-]*money\s*)?(?:valuation|估值)/iu.test(after);
}

module.exports = {
  collectCurrencyMatches,
  parseCadAmountCandidates,
  parseCnyAmountCandidates,
  parseEurAmountCandidates,
  parseFinancingAmountCny,
  parseGbpAmountCandidates,
  parseJpyAmountCandidates,
  parseKrwAmountCandidates,
  parseUsdAmountCandidates,
  parseVagueAmountCny,
  toCadCny,
  toCny,
  toEurCny,
  toGbpCny,
  toJpyCny,
  toKrwCny,
  toUsdCny
};
