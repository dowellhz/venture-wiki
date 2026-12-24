"use strict";

const {
  SOURCE_URL_QUERY_POLICY,
  sourceUrlComparisonKey
} = require("../shared/source-url-identity.js");

const SOURCE_COMPARISON_OPTIONS = Object.freeze({ queryPolicy: SOURCE_URL_QUERY_POLICY.DISCARD });

const { normalizeCompactCompanyName } = require("../shared/company-name-normalizer.js");
const {
  looksLikeCompanyDescriptionName: looksLikeSemanticDescriptionName
} = require("./company-name-semantic-guard.js");

function createCompanyIngestCandidate(input = {}, options = {}) {
  const source = normalizeSource(input.source || input);
  const financing = normalizeFinancing(input.financing || input);
  const rawCompanyName = cleanCell(input.rawCompanyName || input.companyName || input.name || input.nameEn || "");
  const companyName = cleanCell(input.companyName || input.name || input.nameEn || "");
  const aliases = normalizeAliases(input.aliases || input.companyAliases);
  const candidate = {
    kind: "CompanyIngestCandidate",
    companyName,
    rawCompanyName,
    displayName: cleanCell(input.displayName || companyName),
    aliases,
    source,
    financing,
    workflow: normalizeWorkflow(input.workflow || input),
    identityKey: "",
    validation: null
  };
  candidate.identityKey = buildCompanyIngestCandidateIdentityKey(candidate, options);
  candidate.validation = validateCompanyIngestCandidate(candidate, options);
  return candidate;
}

function validateCompanyIngestCandidate(candidate = {}, options = {}) {
  const issues = [];
  const warnings = [];
  const companyName = cleanCell(candidate.companyName);
  if (!companyName) issues.push({ code: "company-name-empty", message: "公司名为空" });
  if (looksLikeFinancingHeadlineName(companyName)) {
    issues.push({ code: "company-name-financing-headline", message: "公司名像融资标题或金额轮次组合" });
  }
  if (looksLikeCompanyDescriptionName(companyName)) {
    issues.push({ code: "company-name-description-fragment", message: "公司名像公司描述短语" });
  }
  if (companyName.length > maxCompanyNameLength(options)) {
    warnings.push({ code: "company-name-long", message: "公司名过长，建议人工核验" });
  }
  if (!cleanCell(candidate.identityKey)) {
    issues.push({ code: "candidate-identity-empty", message: "候选 identity 为空" });
  }
  if (!cleanCell(candidate.source?.url) && !hasFinancingEventIdentity(candidate)) {
    warnings.push({ code: "candidate-weak-identity", message: "缺少 sourceUrl，identity 只能依赖公司名和融资事件" });
  }
  return {
    ok: issues.length === 0,
    status: issues.length ? "invalid" : warnings.length ? "warning" : "valid",
    issues,
    warnings
  };
}

function buildCompanyIngestCandidateIdentityKey(candidate = {}, options = {}) {
  const sourceUrl = normalizeSourceUrl(candidate.source?.url || candidate.sourceUrl);
  if (sourceUrl) return sourceUrl;
  const companyName = normalizeIdentityName(candidate.companyName || candidate.name || candidate.nameEn);
  const financing = candidate.financing || {};
  const event = [
    financing.date || candidate.financingDate || candidate.fundingDate,
    financing.round || candidate.round || candidate.fundingRound,
    financing.amount || candidate.amount || candidate.fundingAmount
  ].map(cleanCell).filter(Boolean).join("|");
  const fallback = cleanCell(options.fallbackKey || "");
  return [companyName, event || fallback].filter(Boolean).join("|");
}

function normalizeSource(input = {}) {
  return {
    url: cleanCell(input.url || input.sourceUrl || input.link),
    title: cleanCell(input.title || input.sourceTitle),
    text: cleanCell(input.text || input.sourceText || input.summary || input.sourceExcerpt || input.sourceSummary),
    provider: cleanCell(input.provider || input.sourceProvider),
    publishedAt: cleanCell(input.publishedAt || input.sourcePublishedAt)
  };
}

function normalizeFinancing(input = {}) {
  return {
    date: cleanCell(input.date || input.financingDate || input.fundingDate),
    round: cleanCell(input.round || input.stage || input.fundingRound),
    amount: cleanCell(input.amount || input.financingAmount || input.fundingAmount),
    investors: normalizeInvestors(input.investors || input.investor)
  };
}

function normalizeWorkflow(input = {}) {
  return {
    status: cleanCell(input.status),
    autoIngestStatus: cleanCell(input.autoIngestStatus || input.ingestStatus),
    quality: cleanCell(input.quality || input.sourceStrength)
  };
}

function normalizeAliases(value) {
  const list = Array.isArray(value) ? value : String(value || "").split(/[、,，;；\n\r/｜|]/);
  return list.map(cleanCell).filter(Boolean).filter((item, index, values) => values.indexOf(item) === index);
}

function normalizeInvestors(value) {
  if (Array.isArray(value)) return value.map(cleanCell).filter(Boolean).join("、");
  return cleanCell(value);
}

function hasFinancingEventIdentity(candidate = {}) {
  const financing = candidate.financing || {};
  return Boolean(cleanCell(candidate.companyName) && (cleanCell(financing.amount) || cleanCell(financing.round) || cleanCell(financing.date)));
}

function looksLikeFinancingHeadlineName(value) {
  const text = cleanCell(value);
  if (!text) return false;
  if (/(?:完成|获得|获|取得|拿到|得到|得).*(?:超|近|约)?\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金|港元)?\s*(?:种子\+\+轮|种子\+轮|种子轮|天使\+轮|天使轮|Pre[-\s]?[ABC]\+?轮?|[A-F]\+?轮|融资|投资)/i.test(text)) return true;
  if (/(?:超|近|约)?\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金|港元)?\s*(?:种子\+\+轮|种子\+轮|种子轮|天使\+轮|天使轮|Pre[-\s]?[ABC]\+?轮?|[A-F]\+?轮|融资|投资)/i.test(text)) return true;
  if (/(?:融资|投资|估值|募资|融资额|金额).*(?:\d|亿|万|美元|人民币|美金|港元)/i.test(text)) return true;
  return false;
}

function looksLikeCompanyDescriptionName(value) {
  const text = cleanCell(value);
  if (!text) return false;
  if (looksLikeSemanticDescriptionName(text)) return true;
  if (/(?:是一家|是美国|是中国|是全球|为一家|服务提供|解决方案|主要从事|致力于|专注于|聚焦于)/.test(text)) return true;
  if (text.length > 24 && /(?:提供商|服务商|平台|公司|企业|项目|品牌)$/.test(text)) return true;
  return false;
}

function normalizeIdentityName(value) {
  return normalizeCompactCompanyName(value);
}

function normalizeSourceUrl(value) {
  return sourceUrlComparisonKey(value, SOURCE_COMPARISON_OPTIONS);
}

function maxCompanyNameLength(options = {}) {
  const value = Number(options.maxCompanyNameLength || 40);
  return Number.isFinite(value) && value > 0 ? value : 40;
}

function cleanCell(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  buildCompanyIngestCandidateIdentityKey,
  createCompanyIngestCandidate,
  looksLikeCompanyDescriptionName,
  looksLikeFinancingHeadlineName,
  normalizeSourceUrl,
  validateCompanyIngestCandidate
};
