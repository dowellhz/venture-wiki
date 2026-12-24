"use strict";

const {
  normalizeFinancingRound
} = require("../../normalizers/financing-normalizer.js");

function normalizeFundingRoundForDisplay(value = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text || isGenericFundingRoundLabel(text)) return "";
  if (/^pre[-\s]?seed(?:轮)?$/i.test(text)) return "Pre-Seed轮";
  const seedDisplay = text.match(/^seed(\+{0,2})$/i);
  if (seedDisplay) return `种子${seedDisplay[1] || ""}轮`;
  const extension = text.match(/^series\s+([a-j])(?:[-\s]?(\d+))?\s+extension$/i);
  if (extension) return `${extension[1].toUpperCase()}${extension[2] ? `-${extension[2]}` : ""}+轮`;
  const series = text.match(/^series\s+([a-j])(?:[-\s]?(\d+))?(\+)?$/i);
  if (series) return `${series[1].toUpperCase()}${series[2] ? `-${series[2]}` : ""}${series[3] || ""}轮`;
  if (/^venture$/i.test(text)) return "股权融资";
  if (/^strategic$/i.test(text)) return "战略融资";
  if (/^ipo$/i.test(text)) return "IPO";
  return normalizeFinancingRound(text);
}

function fundingRoundProgressionRank(value = "") {
  const text = cleanFundingRoundLabel(value).toLowerCase();
  if (!text) return 0;
  if (/pre[-\s]?ipo|上市前/.test(text)) return 290;
  if (/\bipo\b|首次公开募股|上市/.test(text)) return 300;
  if (/战略|strategic|股权|equity|债权|debt/.test(text)) return 200;
  const preSeries = text.match(/^pre[-\s]?(?:series\s*)?([a-j])(?:[-\s]?(\d+))?(\+{0,2})(?:轮|\s*round)?$/i);
  if (preSeries) {
    return 45 + roundLetterIndex(preSeries[1]) * 10
      + (Number(preSeries[2] || 0) ? Math.min(Number(preSeries[2]), 7) / 10 : 0)
      + Math.min(2, preSeries[3].length) * 0.8;
  }
  const series = text.match(/^series\s*([a-j])(?:[-\s]?(\d+))?(\+{0,2})(?:\s*round)?$/i)
    || text.match(/^([a-j])(?:[-\s]?(\d+))?(\+{0,2})轮$/i);
  if (series) {
    const extensionRank = Math.min(2, series[3].length) * 0.8
      + (Number(series[2] || 0) ? Math.min(Number(series[2]), 7) / 10 : 0);
    return 50 + roundLetterIndex(series[1]) * 10 + extensionRank;
  }
  if (/pre[-\s]?seed|preseed|种子前/.test(text)) return 10;
  const seed = text.match(/(?:seed|种子)(\+{0,2})(?:轮)?$/i);
  if (seed) return 20 + Math.min(2, seed[1].length) * 0.8;
  const angel = text.match(/(?:angel|天使)(\+{0,2})(?:轮)?$/i);
  if (angel) return 30 + Math.min(2, angel[1].length) * 0.8;
  return 0;
}

function compareFundingRoundsByProgression(left = "", right = "") {
  const leftRank = fundingRoundProgressionRank(left);
  const rightRank = fundingRoundProgressionRank(right);
  if (leftRank && rightRank && leftRank !== rightRank) return leftRank - rightRank;
  if (leftRank && !rightRank) return -1;
  if (!leftRank && rightRank) return 1;
  return 0;
}

function isGenericFundingRoundLabel(value = "") {
  return /^(?:funding|financing|investment|venture)?\s*round$/i.test(String(value || "").trim());
}

function cleanFundingRoundLabel(value = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return isGenericFundingRoundLabel(text) ? "" : text;
}

function roundLetterIndex(letter = "") {
  return Math.max(0, "abcdefghij".indexOf(String(letter || "").toLowerCase()));
}

module.exports = {
  cleanFundingRoundLabel,
  compareFundingRoundsByProgression,
  fundingRoundProgressionRank,
  isGenericFundingRoundLabel,
  normalizeFundingRoundForDisplay
};
