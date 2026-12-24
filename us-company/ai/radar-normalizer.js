"use strict";

const { buildUsCompanyRadarCandidateMessages } = require("../prompts/radar-candidate-prompt.js");
const { cleanFundingRoundLabel } = require("../../shared-company/funding/funding-round-normalizer.js");
const { buildChinaCompanyClassification } = require("../china-company-classification.js");
const {
  hasCompanyDefinition,
  isNewsHeadlineLike,
  normalizePositioningAssessment
} = require("../business-positioning-validator.js");
const { normalizeInvestorEntities } = require("../../shared-company/funding/investor-entity-normalizer.js");
const {
  isCumulativeFundingAmount,
  normalizeFundingAmountScope
} = require("../../shared-company/funding/funding-amount-scope.js");
const {
  resolveTargetOperatingCompany
} = require("../target-operating-company-classification.js");

function normalizeUsCompanyRadarCandidateResult(parsed = {}) {
  const nameEn = cleanCompanyNameField(parsed.nameEn);
  const oneLinerEn = cleanPositioningText(parsed.oneLinerEn, { lang: "en" });
  const oneLinerZh = cleanPositioningText(parsed.oneLinerZh, { lang: "zh" });
  const descriptionZh = cleanPositioningText(parsed.descriptionZh, { lang: "zh", allowLonger: true });
  const verificationIssues = cleanStringArray(parsed.verificationIssues, 12, 180);
  if (cleanShortModelText(parsed.nameEn, 100) && !nameEn) {
    verificationIssues.push("模型输出的公司名像新闻标题或泛称，已清空并需重新核验正式英文名。");
  }
  if ([parsed.oneLinerEn, parsed.oneLinerZh, parsed.descriptionZh].some(Boolean) && ![oneLinerEn, oneLinerZh, descriptionZh].some(Boolean)) {
    verificationIssues.push("来源只支持融资事件，缺少可确认的业务定位/产品服务描述。");
  }
  const fundingAmountScope = normalizeFundingAmountScope(parsed.fundingAmountScope);
  const parsedFundingAmount = cleanShortModelText(parsed.fundingAmount, 80);
  const parsedCumulativeAmount = cleanShortModelText(parsed.cumulativeFundingAmount, 80);
  const aggregateTopLevel = fundingAmountScope === "cumulative"
    || Boolean(parsedCumulativeAmount && sameFundingAmount(parsedFundingAmount, parsedCumulativeAmount));
  const result = {
    nameEn,
    companyAliases: cleanStringArray(parsed.companyAliases, 12, 100),
    website: cleanUrl(parsed.website),
    domain: cleanShortModelText(parsed.domain, 120).replace(/^https?:\/\//i, "").replace(/\/.*$/, ""),
    oneLinerEn,
    oneLinerZh,
    descriptionZh,
    positioningAssessment: normalizePositioningAssessment(parsed.positioningAssessment),
    headquartersText: cleanShortModelText(parsed.headquartersText, 180),
    ceo: cleanShortModelText(parsed.ceo, 100),
    founders: cleanStringArray(parsed.founders, 8, 100),
    founderProfiles: cleanFounderProfiles(parsed.founderProfiles),
    fundingAmount: aggregateTopLevel ? "" : parsedFundingAmount,
    fundingAmountScope,
    fundingRound: aggregateTopLevel ? "" : cleanFundingRoundText(parsed.fundingRound),
    cumulativeFundingAmount: parsedCumulativeAmount || (aggregateTopLevel ? parsedFundingAmount : ""),
    investors: aggregateTopLevel ? "" : cleanShortModelText(parsed.investors, 240),
    fundingEvents: cleanFundingEvents(parsed.fundingEvents),
    shareholders: cleanStringArray(parsed.shareholders, 12, 120),
    relevantSourceUrls: cleanStringArray(parsed.relevantSourceUrls, 20, 500).map(cleanUrl).filter(Boolean),
    strongSourceUrls: cleanStringArray(parsed.strongSourceUrls, 20, 500).map(cleanUrl).filter(Boolean),
    sourceIdentityAssessments: cleanSourceIdentityAssessments(parsed.sourceIdentityAssessments),
    verificationIssues: Array.from(new Set(verificationIssues)).slice(0, 12),
    confidence: clampConfidence(parsed.confidence)
  };
  const isTargetOperatingCompany = resolveTargetOperatingCompany({
    ...parsed,
    positioningAssessment: result.positioningAssessment,
    relevantSourceUrls: result.relevantSourceUrls,
    verificationIssues: result.verificationIssues,
    confidence: result.confidence
  });
  result.isTargetOperatingCompany = isTargetOperatingCompany;
  result.isUsCompany = isTargetOperatingCompany;
  Object.assign(result, buildChinaCompanyClassification(parsed));
  if (!result.website && result.domain) result.website = `https://${result.domain}`;
  return result;
}

function sameFundingAmount(left = "", right = "") {
  const normalize = (value) => String(value || "").toLowerCase().replace(/\busd\b|\bdollars?\b/g, "").replace(/[^a-z0-9.]+/g, "");
  const leftKey = normalize(left);
  return Boolean(leftKey && leftKey === normalize(right));
}

function cleanSourceIdentityAssessments(value) {
  const array = Array.isArray(value) ? value : [];
  const byUrl = new Map();
  for (const item of array) {
    const url = cleanUrl(item?.url || item?.sourceUrl);
    if (!url) continue;
    byUrl.set(url.toLowerCase(), {
      url,
      sameEntity: item?.sameEntity === true,
      confidence: clampConfidence(item?.confidence),
      matchedEntity: cleanShortModelText(item?.matchedEntity, 160),
      reason: cleanShortModelText(item?.reason, 300)
    });
  }
  return Array.from(byUrl.values()).slice(0, 20);
}

function cleanFounderProfiles(value) {
  const array = Array.isArray(value) ? value : [];
  const cleaned = [];
  const seen = new Set();
  for (const item of array) {
    const profile = {
      name: cleanShortModelText(item?.name, 100),
      role: cleanShortModelText(item?.role, 120),
      backgroundZh: cleanShortModelText(item?.backgroundZh, 260),
      sourceUrl: cleanUrl(item?.sourceUrl)
    };
    const key = profile.name.toLowerCase();
    if (!profile.name || seen.has(key)) continue;
    seen.add(key);
    cleaned.push(profile);
    if (cleaned.length >= 8) break;
  }
  return cleaned;
}

function cleanFundingEvents(value) {
  const array = Array.isArray(value) ? value : [];
  const cleaned = [];
  const seen = new Set();
  for (const item of array) {
    const equityInvestors = normalizeInvestorEntities(
      item?.equityInvestors || item?.investorEntities || item?.investors,
      participantOptions("equity_investor")
    );
    const debtProviders = normalizeInvestorEntities(
      item?.debtProviders,
      participantOptions("debt_provider")
    );
    const otherParticipants = normalizeInvestorEntities(
      item?.otherParticipants,
      participantOptions("other")
    );
    const event = {
      date: cleanShortModelText(item?.date, 80),
      round: cleanFundingRoundText(item?.round),
      amount: cleanShortModelText(item?.amount, 80),
      amountScope: normalizeFundingAmountScope(item?.amountScope),
      equityInvestors,
      debtProviders,
      otherParticipants,
      investorEntities: equityInvestors,
      investors: "",
      valuation: cleanShortModelText(item?.valuation, 120),
      transactionQualifier: cleanShortModelText(item?.transactionQualifier, 120),
      sourceUrl: cleanUrl(item?.sourceUrl),
      sourceTitle: cleanShortModelText(item?.sourceTitle, 180),
      participantReviewStatus: "unresolved"
    };
    event.investors = event.investorEntities.length
      ? event.investorEntities.map((investor) => investor.name).join(", ")
      : cleanShortModelText(item?.investors, 240);
    const key = [event.date, event.round, event.amount, event.investors, event.sourceUrl].join("|").toLowerCase();
    if (!key.replace(/\|/g, "") || isCumulativeFundingAmount(event)) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(event);
  }
  return cleaned.slice(0, 12);
}

function participantOptions(financingRole) {
  return {
    cleanName: (value) => cleanShortModelText(value, 120),
    cleanRole: (value) => cleanShortModelText(value, 40),
    financingRole,
    status: "pending"
  };
}

function cleanStringArray(value, limit, maxLength) {
  const array = Array.isArray(value) ? value : (value ? [value] : []);
  const seen = new Set();
  const result = [];
  for (const item of array) {
    const text = cleanShortModelText(item, maxLength);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    result.push(text);
    if (result.length >= limit) break;
  }
  return result;
}

function cleanShortModelText(value, maxLength) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function cleanFundingRoundText(value) {
  return cleanFundingRoundLabel(cleanShortModelText(value, 80));
}

function cleanCompanyNameField(value) {
  const text = cleanShortModelText(value, 100);
  if (!text) return "";
  if (isNewsHeadlineLike(text)) return "";
  if (/^(sector|general|robotaxis|scaled|sail|ai|startup|company|snapshot|funding|round)$/i.test(text)) return "";
  return text;
}

function cleanPositioningText(value, { lang = "en", allowLonger = false } = {}) {
  const text = cleanShortModelText(value, allowLonger ? 500 : 320);
  if (!text) return "";
  if (isNewsHeadlineLike(text) && !hasCompanyDefinition(text, lang)) return "";
  if (lang === "zh" && /^(本轮融资|融资金额|投资方|领投方|跟投方|估值)[:：]/.test(text)) return "";
  if (lang === "en" && /^(funding|round|amount|investors?|valuation)[:：]/i.test(text)) return "";
  return text;
}

function cleanUrl(value) {
  const text = cleanShortModelText(value, 500);
  if (!text) return "";
  try {
    const url = new URL(text);
    if (!/^https?:$/.test(url.protocol)) return "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

function clampConfidence(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, Number(number.toFixed(2))));
}

module.exports = {
  buildUsCompanyRadarCandidateMessages,
  normalizeUsCompanyRadarCandidateResult,
  hasCompanyDefinition,
  isNewsHeadlineLike
};
