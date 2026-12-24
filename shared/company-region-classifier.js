"use strict";

const {
  CHINA_LOCATION_PATTERN,
  OVERSEAS_LOCATIONS,
  resolveCompanyLocation
} = require("./company-location-resolver.js");

const REGION = Object.freeze({
  CN: "CN",
  OVERSEAS: "OVERSEAS",
  UNKNOWN: "UNKNOWN"
});

const CHINA_COMPANY_PATTERN = /有限责任公司|股份有限公司|科技有限公司|中国公司|中国企业|中國公司|中國企業|国内创业公司|国内企业|国产/u;
const CHINA_CURRENCY_PATTERN = /人民币|万元人民币|亿元人民币|(?:^|[^美港澳台])(?:[0-9.]+)\s*(?:万|亿)元(?!美元|港元|新台币)/u;

const LOCATION_PREDICATE = "(?:总部|总部位于|总部设在|总部设立于|注册地|注册于|注册在|所在地|based|headquartered|incorporated)";
const CN_LOCATION = `(?:${CHINA_LOCATION_PATTERN.source})`;
const COMPANY_ENTITY_TERM = "(?:公司|企业|科技|创企|创业公司|初创公司|提供商|开发商|制造商|平台|startup|start-up|company|firm|inc\\.?|corp\\.?)";
const NON_HEADQUARTERS_CONTEXT_PATTERN = /市场|客户|销售|出口|进入|拓展|覆盖|基地|子公司|分公司|投资|领投|参投|基金|养老金|大学|学院|博士|赛道|项目|竞争对手|竞品|竞争者|包括|对标/u;
const OVERSEAS_COUNTRIES = OVERSEAS_LOCATIONS;

function classifyCompanyRegion(input = {}) {
  const structured = normalizeTexts([
    input.country,
    input.companyCountry,
    input.nation,
    input.headquarters,
    input.headquarter,
    input.headquartersLocation,
    input.registeredAddress,
    input.address,
    input.location,
    input.basicInfo?.国家,
    input.basicInfo?.总部地址,
    input.basicInfo?.总部,
    input.basicInfo?.注册地,
    input.basicInfo?.所在地,
    input.basicInfo?.地区,
    input.basicInfo?.地址,
    ...(Array.isArray(input.structuredTexts) ? input.structuredTexts : [])
  ]);
  const structuredResult = classifyStructuredText(structured);
  if (structuredResult.region !== REGION.UNKNOWN) return structuredResult;

  const evidence = normalizeTexts([
    input.companyName,
    input.summary,
    input.description,
    input.business,
    input.industry,
    input.financingAmount,
    input.financingCurrency,
    input.investors,
    ...(Array.isArray(input.evidenceTexts) ? input.evidenceTexts : []),
    ...(Array.isArray(input.sourceTitles) ? input.sourceTitles : [])
  ]);
  const contextualResult = classifyEvidenceText(evidence);
  if (contextualResult.region !== REGION.UNKNOWN) return contextualResult;

  if (hasStrongChinaCompanyEvidence(evidence) || hasChinaFinancingCurrencyEvidence(input)) {
    return {
      region: REGION.CN,
      countryCode: "CN",
      countryName: "中国",
      confidence: "medium",
      reason: "公司名称、币种或法律形态显示中国归属",
      evidence: pickMatchedEvidence(evidence, [CHINA_COMPANY_PATTERN]) || pickMatchedEvidence(normalizeTexts([
        input.financingAmount,
        input.financingCurrency
      ]), [CHINA_CURRENCY_PATTERN])
    };
  }

  return {
    region: REGION.UNKNOWN,
    countryCode: "",
    countryName: "",
    confidence: "low",
    reason: "缺少明确总部、注册地或公司归属证据",
    evidence: ""
  };
}

function classifyStructuredText(text = "") {
  const value = cleanText(text);
  if (!value) return unknown();
  const resolved = resolveCompanyLocation(value);
  if (resolved?.countryCode === "CN") {
    return {
      region: REGION.CN,
      countryCode: "CN",
      countryName: "中国",
      confidence: "high",
      reason: "结构化总部/注册地字段显示中国归属",
      evidence: resolved.evidence
    };
  }
  if (resolved) {
    return {
      region: REGION.OVERSEAS,
      countryCode: resolved.countryCode,
      countryName: resolved.countryName,
      confidence: resolved.confidence,
      reason: "结构化总部/注册地字段显示海外归属",
      evidence: resolved.evidence
    };
  }
  return unknown();
}

function classifyEvidenceText(text = "") {
  const value = cleanText(text);
  if (!value) return unknown();
  const cnMatch = matchChinaCompanyContext(value);
  if (cnMatch) {
    return {
      region: REGION.CN,
      countryCode: "CN",
      countryName: "中国",
      confidence: "medium",
      reason: "文本中出现明确公司所在地证据",
      evidence: cnMatch
    };
  }
  const overseas = matchOverseasLocationPredicate(value);
  if (overseas) {
    return {
      region: REGION.OVERSEAS,
      countryCode: overseas.countryCode,
      countryName: overseas.countryName,
      confidence: "medium",
      reason: "文本中出现明确海外公司所在地证据",
      evidence: overseas.evidence
    };
  }
  return unknown();
}

function matchOverseasLocationPredicate(text = "") {
  for (const country of OVERSEAS_COUNTRIES) {
    const match = matchCountryCompanyContext(String(text || ""), country[2].source);
    if (match) return { countryCode: country[0], countryName: country[1], evidence: match };
  }
  return null;
}

function matchOverseasCountry(text = "") {
  for (const [countryCode, countryName, pattern] of OVERSEAS_COUNTRIES) {
    const match = String(text || "").match(pattern);
    if (match) return { countryCode, countryName, evidence: match[0] };
  }
  return null;
}

function hasChinaCompanyEvidence(value = "") {
  const text = cleanText(value);
  return hasStrongChinaCompanyEvidence(text)
    || Boolean(matchChinaCompanyContext(text))
    || (text.length <= 40 && hasChinaLocationEvidence(text) && !/市场|客户|销售|出口|进入|拓展|覆盖/u.test(text));
}

function hasStrongChinaCompanyEvidence(value = "") {
  const text = cleanText(value);
  return CHINA_COMPANY_PATTERN.test(text)
    || Boolean(matchChinaCompanyContext(text));
}

function hasChinaFinancingCurrencyEvidence(input = {}) {
  const text = normalizeTexts([input.financingAmount, input.financingCurrency]);
  if (!text) return false;
  return CHINA_CURRENCY_PATTERN.test(text) && !/美元|USD|港元|HKD|新台币|TWD|\$/iu.test(text);
}

function matchChinaCompanyContext(text = "") {
  return matchCountryCompanyContext(text, CN_LOCATION);
}

function matchCountryCompanyContext(text = "", countryPatternSource = "") {
  const value = cleanText(text);
  if (!value || !countryPatternSource) return "";
  const patterns = [
    new RegExp(`${LOCATION_PREDICATE}.{0,48}(?:${countryPatternSource})`, "iu"),
    new RegExp(`(?:是|为|属于|\\bis\\b|\\bare\\b).{0,16}(?:${countryPatternSource}).{0,28}${COMPANY_ENTITY_TERM}`, "iu")
  ];
  for (const pattern of patterns) {
    const match = value.match(pattern);
    if (!match?.[0]) continue;
    const context = value.slice(Math.max(0, match.index - 36), Math.min(value.length, match.index + match[0].length + 36));
    if (NON_HEADQUARTERS_CONTEXT_PATTERN.test(context)) continue;
    return match[0].slice(0, 120);
  }
  return "";
}

function hasChinaLocationEvidence(value = "") {
  return CHINA_LOCATION_PATTERN.test(String(value || ""));
}

function hasOverseasLocationEvidence(value = "") {
  return Boolean(matchOverseasCountry(cleanText(value)));
}

function isLatinCompanyName(value = "") {
  const text = cleanText(value);
  return /[A-Za-z]/.test(text) && !/[\u4e00-\u9fa5]/u.test(text);
}

function cleanText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function normalizeTexts(values = []) {
  return values.flatMap((value) => Array.isArray(value) ? value : [value])
    .map((value) => cleanText(value))
    .filter(Boolean)
    .join(" ");
}

function pickMatchedEvidence(text = "", patterns = []) {
  for (const pattern of patterns) {
    const match = String(text || "").match(pattern);
    if (match?.[0]) return match[0].slice(0, 120);
  }
  return "";
}

function unknown() {
  return {
    region: REGION.UNKNOWN,
    countryCode: "",
    countryName: "",
    confidence: "low",
    reason: "缺少明确地区证据",
    evidence: ""
  };
}

module.exports = {
  REGION,
  classifyCompanyRegion,
  hasChinaCompanyEvidence,
  hasChinaLocationEvidence,
  hasOverseasLocationEvidence,
  isLatinCompanyName
};
