"use strict";

const {
  cleanIndustry,
  cleanText,
  dedupeStrings,
  normalizeCompanyDisplayName,
  normalizeStringList,
  truncate
} = require("./common-utils.js");

function finalizeEvent(event = {}) {
  const next = {
    ...event,
    industry: cleanIndustry(event.industry),
    aliases: dedupeStrings(normalizeStringList(event.aliases)).slice(0, 8),
    tags: dedupeStrings(normalizeStringList(event.tags)).slice(0, 8),
    investors: dedupeStrings(normalizeStringList(event.investors)).slice(0, 10),
    sourceUrls: dedupeStrings(event.sourceUrls || []).slice(0, 8),
    sourceTitles: dedupeStrings(normalizeStringList(event.sourceTitles)).slice(0, 8)
  };
  const cleanName = normalizeEventCompanyName(next.companyName || next.displayName, next);
  if (cleanName) {
    next.companyName = cleanName;
    next.displayName = cleanName;
  }
  next.industry = normalizeEventIndustry(next.industry, next) || inferIndustry(next);
  const amount = normalizeEventFinancingAmount(next);
  next.financingAmount = amount.financingAmount;
  next.financingValuation = amount.financingValuation || cleanText(next.financingValuation || next.valuation);
  next.evidenceLevel = next.sourceUrls.length >= 2 || (next.sourceUrls.length && next.entryId) ? "strong" : next.sourceUrls.length ? "medium" : "pending";
  next.summary = truncate(cleanText(next.summary), 280);
  next.business = truncate(cleanText(next.business), 280);
  next.whyItMatters = truncate(cleanText(next.whyItMatters), 220);
  return next;
}

function normalizeEventCompanyName(name = "", event = {}) {
  const current = cleanText(name);
  const fromComma = current.match(/,\s*([A-Z][A-Za-z0-9.&'-]*(?:\s+[A-Z][A-Za-z0-9.&'-]*){0,3})$/);
  if (fromComma) return normalizeCompanyDisplayName(fromComma[1]);
  if (!isGenericOrPollutedCompanyName(current)) return normalizeCompanyDisplayName(current);
  const titleName = extractCompanyNameFromSourceTitles(event.sourceTitles || []);
  return normalizeCompanyDisplayName(titleName || current);
}

function isGenericOrPollutedCompanyName(value = "") {
  const text = cleanText(value);
  return !text
    || /^(private|general|sector|robotaxis|startup|company|amid record robotics funding)$/i.test(text)
    || /^(amid|inside|why|how|this|the|a|an)\b/i.test(text)
    || /[,;:]/.test(text);
}

function extractCompanyNameFromSourceTitles(sourceTitles = []) {
  for (const title of sourceTitles.map(cleanText).filter(Boolean)) {
    const afterColon = title.match(/^[^:：]{1,40}[:：]\s*([A-Z][A-Za-z0-9.&'-]*(?:\s+[A-Z][A-Za-z0-9.&'-]*){0,3})/);
    if (afterColon) return afterColon[1];
    const fundingLead = title.match(/^([A-Z][A-Za-z0-9.&'-]*(?:\s+[A-Z][A-Za-z0-9.&'-]*){0,3})\s+(?:raises?|raised|lands?|gets?|announces?|closes?|secures?)\b/i);
    if (fundingLead) return fundingLead[1];
    const articleCompany = title.match(/\b(?:startup|company)\s+([A-Z][A-Za-z0-9.&'-]*(?:\s+[A-Z][A-Za-z0-9.&'-]*){0,3})\s+(?:raises?|raised|lands?|gets?|announces?|closes?|secures?)\b/i);
    if (articleCompany) return articleCompany[1];
  }
  return "";
}

function normalizeEventIndustry(industry = "", event = {}) {
  const current = cleanIndustry(industry);
  const text = [event.companyName, event.displayName, event.summary, event.business, ...(event.sourceTitles || [])].join(" ");
  if (/AI infrastructure|inference|compute|agent infrastructure|推理引擎|沙盒|基础设施/i.test(text)) return "AI 基础设施";
  if (/coding|code review|developer|engineering team|software|security|vulnerabilities|planner|编程|代码|软件|开发工具|漏洞/i.test(text)) return "AI / 软件";
  if (/game|gaming|游戏/i.test(text)) return "AI / 游戏";
  if (/home services|vertical application|operating system for home services|家庭服务|垂直应用/i.test(text)) return "AI / 垂直应用";
  if (/trading|financial|finance|alpha|Nasdaq|金融|交易/i.test(text)) return "AI / 金融";
  if (/privacy|private ai|venice\.?ai|隐私/i.test(text)) return "AI / 隐私";
  if (/model performance|benchmark|leaderboard|arena|评测|排行榜/i.test(text)) return "AI / 评测";
  return current;
}

function hasWeeklyEventFinancingEvidence(event = {}) {
  if (event.financingAmount || event.financingValuation || event.financingRound || event.investors?.length) return true;
  const text = [event.summary, event.business, ...(event.sourceTitles || [])].join(" ");
  return /融资|投资|估值|funding|fundraise|fundraising|raises?|raised|lands?|closes?|secures?|Series|seed|round|valuation/i.test(text);
}

function normalizeEventFinancingAmount(event = {}) {
  const amount = normalizeAmountCurrencyFromContext(
    cleanText(event.financingAmount || event.amount || event.fundingAmount || ""),
    event
  );
  const valuation = cleanText(event.financingValuation || event.valuation || "");
  if (!amount) return { financingAmount: "", financingValuation: valuation };
  if (hasValuationMarker(amount) && !hasFinancingAmountMarker(amount)) {
    return { financingAmount: "", financingValuation: valuation || amount };
  }
  const text = [event.companyName, event.financingRound, event.summary, ...(event.sourceTitles || []), ...(event.sourceUrls || [])].join(" ");
  if (isValuationOnlyFinancingAmount(amount, text, event)) return { financingAmount: "", financingValuation: valuation || amount };
  return { financingAmount: amount, financingValuation: valuation };
}

function normalizeAmountCurrencyFromContext(amount = "", event = {}) {
  const current = cleanText(amount);
  if (!current || hasExplicitCurrency(current)) return current;
  const context = [
    event.companyName,
    event.displayName,
    event.financingRound,
    event.summary,
    event.business,
    ...(event.sourceTitles || [])
  ].map(cleanText).filter(Boolean).join(" ");
  if (!context) return current;
  if (hasKrwContext(current, context)) return appendKrwUnit(current);
  return current;
}

function hasExplicitCurrency(value = "") {
  return /(?:\$|USD|美元|美金|人民币|RMB|CNY|元|加元|CAD|C\$|won|KRW|韩元|韓元|₩|yen|JPY|日元|日圓|¥|euros?|EUR|欧元|歐元|€|pounds?|GBP|英镑|英鎊|£)/iu.test(value);
}

function hasKrwContext(amount = "", context = "") {
  const latin = amount.match(/^([0-9]+(?:\.[0-9]+)?)\s*(billion|million|thousand|B|M|K)$/iu);
  if (latin) {
    const number = escapeRegExpForLocalMatch(latin[1]);
    const unit = escapeRegExpForLocalMatch(latin[2]);
    return new RegExp(`\\b${number}\\s*${unit}\\s*(?:won|KRW|韩元|韓元)\\b`, "iu").test(context);
  }
  const chinese = amount.match(/^([0-9]+(?:\.[0-9]+)?)\s*(亿|万)$/u);
  if (chinese) {
    const number = escapeRegExpForLocalMatch(chinese[1]);
    const unit = escapeRegExpForLocalMatch(chinese[2]);
    return new RegExp(`${number}\\s*${unit}\\s*(?:韩元|韓元|KRW|won)`, "iu").test(context);
  }
  return false;
}

function appendKrwUnit(amount = "") {
  return /(?:亿|万)$/u.test(amount) ? `${amount}韩元` : `${amount} won`;
}

function isValuationOnlyFinancingAmount(amount = "", text = "", event = {}) {
  const haystack = cleanText(text);
  const escaped = escapeRegExpForLocalMatch(amount);
  if (escaped && hasExplicitValuationLabel(escaped, haystack)) return true;
  const compactAmount = amount.replace(/\s+/g, "");
  const compactText = haystack.replace(/\s+/g, "");
  if (compactAmount && hasExplicitValuationLabel(escapeRegExpForLocalMatch(compactAmount), compactText)) return true;
  return /^Anthropic$/i.test(cleanText(event.companyName || event.displayName)) && /^\$?\s*65\s*B(?:illion)?$/i.test(amount);
}

function hasValuationMarker(value = "") {
  return /valuation|valued\s+at|估值/iu.test(cleanText(value));
}

function hasFinancingAmountMarker(value = "") {
  return /融资|募资|筹集|筹得|投资|funding|financing|raised?|raises?|round|investment/iu.test(cleanText(value));
}

function hasExplicitValuationLabel(escapedAmount, text = "") {
  const separator = String.raw`[\s,，:：()（）-]{0,12}`;
  const qualifier = String.raw`(?:pre${separator}money|post${separator}money)?`;
  const relation = String.raw`(?:of|at|为|达|达到|约)?`;
  return new RegExp(
    `${escapedAmount}${separator}${qualifier}${separator}(?:valuation|估值)`
      + `|(?:valuation|估值)${separator}${relation}${separator}${escapedAmount}`,
    "iu"
  ).test(text);
}

function escapeRegExpForLocalMatch(value = "") {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function inferIndustry(event = {}) {
  const text = [event.summary, event.business, event.whyItMatters, ...(event.sourceTitles || []), ...(event.sourceUrls || [])].join(" ");
  if (/robotaxi|autonomous vehicle|self-driving|robot|机器人|具身/i.test(text)) return "AI / 机器人";
  if (/data centers?|datacenters?|AI infrastructure|GPU|compute|inference/i.test(text)) return "AI 基础设施";
  if (/bio|pharma|clinical|drug|health|医疗|生物|医药/i.test(text)) return "医疗健康 / 生命科学";
  if (/semiconductor|chip|半导体|芯片/i.test(text)) return "半导体 / 先进制造";
  if (/battery|energy|climate|solar|grid|能源|储能|新能源/i.test(text)) return "新能源 / 气候科技";
  return "";
}

module.exports = {
  finalizeEvent,
  hasWeeklyEventFinancingEvidence,
  normalizeAmountCurrencyFromContext
};
