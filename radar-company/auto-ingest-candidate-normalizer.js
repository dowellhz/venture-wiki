"use strict";

const { cleanCell } = require("./auto-ingest-text-utils.js");

function normalizeFinancingCandidateFields(candidate = {}, fallbackText = "") {
  const text = cleanCell([
    candidate.sourceTitle,
    candidate.summary,
    candidate.sourceText,
    fallbackText
  ].filter(Boolean).join(" "));
  const next = {
    ...candidate,
    round: cleanCell(candidate.round),
    amount: cleanCell(candidate.amount),
    investors: normalizeInvestorText(candidate.investors)
  };
  if (next.amount && isValuationOnlyAmount(text, next.amount)) next.amount = "";
  if (!next.round && looksLikeFinancingRound(next.amount)) {
    next.round = next.amount;
    next.amount = "";
  }
  if (!next.amount && looksLikeFinancingAmount(next.investors)) {
    next.amount = next.investors;
    next.investors = "";
  }
  if (!next.round) next.round = extractFinancingRound(text);
  if (!next.amount) next.amount = extractFinancingAmount(text);
  if (next.investors) next.investors = normalizeInvestorText(next.investors);
  return next;
}

function looksLikeFinancingRound(value) {
  return /^(?:种子\+\+轮|种子\+轮|种子轮|天使\+轮|天使轮|Pre[-\s]?[ABC]\+?轮?|[A-F]\+?轮|战略轮融资|战略融资|战略投资|股权融资|新一轮融资|首轮融资|孵化轮融资|IPO)$/i.test(cleanCell(value));
}

function looksLikeFinancingAmount(value) {
  return /^(?:超|近|约)?\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金|港元)?$|^数(?:十|百|千)?万(?:元|人民币|美元|美金)?$|^数亿(?:元|人民币|美元|美金)?$|^亿元(?:人民币|美元|美金)?$|^千万级(?:人民币|元)?$|^未透露$/i.test(cleanCell(value));
}

function extractFinancingRound(text) {
  const match = cleanCell(text).match(/(?:种子\+\+轮|种子\+轮|种子轮|天使\+轮|天使轮|Pre[-\s]?[ABC]\+?轮?|[A-F]\+?轮|战略轮融资|战略融资|战略投资|股权融资|新一轮融资|首轮融资|孵化轮融资|IPO)/i);
  return cleanCell(match?.[0] || "");
}

function extractFinancingAmount(text) {
  const value = cleanCell(text);
  for (const match of value.matchAll(amountPattern())) {
    if (!isValuationAmountMatch(value, match)) return cleanCell(match[0] || "");
  }
  return "";
}

function normalizeInvestorText(value) {
  return cleanCell(value)
    .replace(/^(近日|今日|公司|本次|本轮|此轮|融资由|投资方为|投资方包括|由)/, "")
    .replace(/，?本轮.*$/g, "")
    .split(/[，,；;]/)
    .map((item) => cleanCell(item).replace(/(?:联合领投|领投|参投|跟投|共同投资|参与|投资)$/g, "").trim())
    .filter((item) => !isInvestorTextNoise(item))
    .filter(Boolean)
    .join("、")
    .replace(/(?:等|等机构|等投资|投资)$/g, "")
    .trim();
}

function amountPattern() {
  return /(?:超|近|约)?\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金|港元)?|数(?:十|百|千)?万(?:元|人民币|美元|美金)?|数亿(?:元|人民币|美元|美金)?|亿元(?:人民币|美元|美金)?|千万级(?:人民币|元)?|未透露/gi;
}

function isValuationOnlyAmount(text, amount) {
  const value = cleanCell(text);
  const target = normalizeAmountToken(amount);
  if (!value || !target) return false;
  let matched = false;
  for (const match of value.matchAll(amountPattern())) {
    if (normalizeAmountToken(match[0]) !== target) continue;
    matched = true;
    if (!isValuationAmountMatch(value, match)) return false;
  }
  return matched;
}

function isValuationAmountMatch(text, match) {
  const index = Number(match.index || 0);
  const before = text.slice(Math.max(0, index - 12), index);
  const after = text.slice(index + String(match[0] || "").length, index + String(match[0] || "").length + 8);
  return /(?:投前|投后)?估值|市值/.test(before) || /估值|市值/.test(after);
}

function normalizeAmountToken(value) {
  return cleanCell(value)
    .replace(/^(?:超|近|约)/, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

function isInvestorTextNoise(value) {
  const text = cleanCell(value);
  if (!text) return true;
  if (/(?:投前|投后)?估值|市值/.test(text) && /(?:\d|亿|万|美元|人民币|美金|港元)/.test(text)) return true;
  if (/成为[^。；;，,]{0,40}估值最高/.test(text)) return true;
  if (looksLikeFinancingAmount(text)) return true;
  return /(?:获得|完成|宣布|获).*(?:融资|投资)/.test(text);
}

module.exports = {
  normalizeFinancingCandidateFields
};
