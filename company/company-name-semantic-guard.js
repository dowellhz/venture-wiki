"use strict";

function inspectCompanyNameText(value = {}) {
  const text = cleanCell(value);
  if (!text) return { looksLikeDescription: false, reason: "" };
  const copula = findSentenceConnector(text, ["是", "为"]);
  if (copula && looksLikeSubjectPredicateSentence(text, copula)) {
    return { looksLikeDescription: true, reason: "subject-predicate-description" };
  }
  if (containsAny(text, ["专注", "聚焦", "面向", "提供", "从事", "研发", "服务于", "致力于"]) && text.length > 12) {
    return { looksLikeDescription: true, reason: "business-description-verb" };
  }
  return { looksLikeDescription: false, reason: "" };
}

function looksLikeCompanyDescriptionName(value = {}) {
  return inspectCompanyNameText(value).looksLikeDescription;
}

function looksLikeSubjectPredicateSentence(text, connector) {
  const subject = text.slice(0, connector.index).trim();
  const predicate = text.slice(connector.index + connector.token.length).trim();
  if (subject.length < 2 || subject.length > 24) return false;
  if (predicate.length < 4) return false;
  if (containsAny(subject, ["公司", "企业", "项目", "平台", "品牌"]) && subject.length <= 4) return false;
  if (containsAny(predicate, ["完成", "获得", "融资", "投资", "领投"]) && predicate.length < 8) return false;
  return true;
}

function findSentenceConnector(text, connectors) {
  for (const token of connectors) {
    const index = text.indexOf(token);
    if (index > 0 && index < text.length - token.length) return { token, index };
  }
  return null;
}

function containsAny(text, values) {
  return values.some((item) => text.includes(item));
}

function cleanCell(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  inspectCompanyNameText,
  looksLikeCompanyDescriptionName
};
