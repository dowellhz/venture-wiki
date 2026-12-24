"use strict";

const { singleLine } = require("../shared/document-analysis-utils.js");

function groundProspectusClaims(claims = [], pages = []) {
  const pageByNumber = new Map((Array.isArray(pages) ? pages : []).map((page) => [Number(page?.page), normalizeEvidenceText(page?.text)]));
  if (!pageByNumber.size) {
    return {
      claims: claims.map((claim) => ({ ...claim, grounding: claim.grounding || { status: "not_checked", reason: "未提供分页原文" } })),
      rejected: []
    };
  }
  const accepted = [];
  const rejected = [];
  for (const claim of claims) {
    const quote = singleLine(claim.prospectusQuote);
    const citedPages = Array.isArray(claim.prospectusPages) ? claim.prospectusPages : [];
    const quoteText = normalizeEvidenceText(quote);
    const matchedPage = quoteText
      ? citedPages.find((page) => pageByNumber.get(Number(page))?.includes(quoteText))
      : null;
    if (matchedPage) {
      accepted.push({
        ...claim,
        claimType: "prospectus_fact",
        prospectusQuote: quote,
        grounding: { status: "verified", page: Number(matchedPage), quote }
      });
      continue;
    }
    rejected.push({
      id: claim.id,
      prospectusPages: citedPages,
      reason: quote ? "引文未在所标页码找到" : "缺少逐字招股书引文"
    });
  }
  return { claims: accepted, rejected };
}

function buildSafeResearchQuestionClaims(companyName = "目标公司") {
  const company = singleLine(companyName) || "目标公司";
  return [
    ["safe_product", "product", `${company}的核心产品能否形成可收费、可复制的收入与壁垒`, "high"],
    ["safe_financial", "financial", `${company}的收入增长能否转化为可持续毛利和经营现金流`, "critical"],
    ["safe_competition", "competition", `${company}的市场地位能否在可比口径和替代方案下成立`, "high"],
    ["safe_valuation", "valuation", `${company}的发行估值能否获得业绩和可比交易支撑`, "critical"]
  ].map(([id, category, statement, importance]) => ({
    id,
    category,
    statement,
    prospectusPages: [],
    prospectusQuote: "",
    importance,
    verificationGoal: statement,
    claimType: "research_question",
    grounding: { status: "research_question", reason: "用于规划核验，不是公司事实或公司声明" }
  }));
}

function ensureMinimumGroundedClaims(claims = [], companyName = "目标公司", minimum = 4) {
  const byId = new Map((Array.isArray(claims) ? claims : []).map((claim) => [claim.id, claim]));
  for (const fallback of buildSafeResearchQuestionClaims(companyName)) {
    if (byId.size >= minimum) break;
    if (!byId.has(fallback.id)) byId.set(fallback.id, fallback);
  }
  return Array.from(byId.values());
}

function normalizeEvidenceText(value = "") {
  return String(value || "").normalize("NFKC").replace(/\s+/gu, "").trim();
}

module.exports = {
  buildSafeResearchQuestionClaims,
  ensureMinimumGroundedClaims,
  groundProspectusClaims,
  normalizeEvidenceText
};
