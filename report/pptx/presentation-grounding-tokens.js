"use strict";

function extractPresentationNumericTokens(value) {
  return String(value || "")
    .replace(/(\d),(?=\d{3}(?:\D|$))/g, "$1")
    .match(/\d+(?:\.\d+)?%?/g) || [];
}

function comparablePresentationText(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .toLowerCase();
}

function canonicalPresentationNumericToken(value) {
  const token = String(value || "");
  const percentage = token.endsWith("%");
  const number = Number(percentage ? token.slice(0, -1) : token);
  if (!Number.isFinite(number)) return token;
  return `${number}${percentage ? "%" : ""}`;
}

module.exports = {
  canonicalPresentationNumericToken,
  comparablePresentationText,
  extractPresentationNumericTokens
};
