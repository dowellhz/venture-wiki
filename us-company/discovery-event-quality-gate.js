"use strict";

const { isWeakDiscoveryCompanyName } = require("./discovery-candidate-service.js");
const {
  FUNDING_AMOUNT_SCOPES,
  normalizeFundingAmountScope
} = require("../shared-company/funding/funding-amount-scope.js");

function assessExtractedDiscoveryEvent(event = {}, extraction = {}) {
  const reasons = [];
  if (extraction.classification !== "operating_company_funding") reasons.push("不是经营性公司的融资事件");
  if (extraction.isChineseCompany && Number(extraction.chinaCompanyConfidence || 0) >= 0.9) {
    reasons.push("高置信度判定为中国公司，应归档海外候选");
  }
  if (!event.companyName) reasons.push("缺少可确认的公司名称");
  if (isWeakDiscoveryCompanyName(event.companyName)) reasons.push("公司名称像泛称或新闻标题");
  if (event.isOperatingCompany !== true) reasons.push("未确认融资主体为经营性公司");
  if (Number(event.confidence || 0) < 0.72) reasons.push("实体与融资事件置信度不足");
  if (event.fundingAmount) {
    const amountScope = normalizeFundingAmountScope(event.fundingAmountScope);
    if (amountScope === FUNDING_AMOUNT_SCOPES.CUMULATIVE) reasons.push("累计融资额不是独立融资事件");
    if (amountScope === FUNDING_AMOUNT_SCOPES.UNKNOWN && !event.fundingRound) {
      reasons.push("融资金额未确认属于本轮融资");
    }
  }
  const evidence = Array.isArray(event.evidence) ? event.evidence : [];
  if (!evidence.some((item) => item.field === "company_name" && item.quote && item.sourceUrl)) {
    reasons.push("缺少公司实体原文证据");
  }
  if (!evidence.some((item) => item.field === "funding_event" && item.quote && item.sourceUrl)) {
    reasons.push("缺少融资事件原文证据");
  }
  return {
    accepted: reasons.length === 0,
    reasons
  };
}

module.exports = { assessExtractedDiscoveryEvent };
