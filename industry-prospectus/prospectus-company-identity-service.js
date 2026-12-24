"use strict";

const { normalizeDocumentText, singleLine } = require("../shared/document-analysis-utils.js");
const { toSimplifiedChinese } = require("../shared/chinese-text-normalizer.js");

const NON_ISSUER_NAMES = new Set([
  "香港交易及結算所有限公司",
  "香港聯合交易所有限公司",
  "香港中央結算有限公司"
]);
const ENGLISH_LEGAL_SUFFIX_PATTERN = String.raw`(?:Co\.?,?\s*Ltd\.?|Limited|Inc\.?|Incorporated|Corporation|Corp\.?|P\.?L\.?C\.?)`;
const GENERIC_CHINESE_IDENTITY_PATTERN = /(?:註冊|注册)(?:成立|設立|设立|存續|存续)|(?:開曼群島|开曼群岛|英屬處女群島|英属维尔京群岛|百慕達|百慕大).{0,20}(?:公司|企業|企业)|^(?:本公司|本集團|本集团|發行人|发行人|申請人|申请人)(?:股份)?有限公司$/u;
const GENERIC_ENGLISH_IDENTITY_PATTERN = /(?:incorporated|registered|formed|domiciled)\s+(?:in|under)|^(?:the\s+)?(?:company|issuer|applicant)\s+(?:limited|inc\.?|corporation)$/i;

function extractProspectusCompanyIdentity(pages = [], submittedName = "", contentFallbackName = "") {
  const coverText = normalizeDocumentText((pages || []).slice(0, 4).map((page) => page?.text || "").join("\n"));
  const identityCandidates = collectProspectusCompanyIdentityCandidates(coverText);
  const selectedCandidate = identityCandidates[0] || null;
  const chineseLegalName = identityCandidates.find((candidate) => candidate.language === "zh")?.name || "";
  const englishLegalName = identityCandidates.find((candidate) => candidate.language === "en")?.name || "";
  const chineseBrand = toChineseBrandName(chineseLegalName);
  const englishBrand = toEnglishBrandName(englishLegalName);
  const submittedCandidate = singleLine(submittedName);
  const explicitName = isUsableSubmittedCompanyName(submittedCandidate) ? submittedCandidate : "";
  const rawContentFallback = singleLine(contentFallbackName);
  const contentFallback = isUsableProspectusCompanyName(rawContentFallback) ? rawContentFallback : "";
  const companyName = explicitName || selectedCandidate?.name || contentFallback;
  const companySearchName = chineseBrand || englishBrand || companyName;
  const companyAliases = uniqueNames([
    companyName,
    chineseLegalName,
    chineseBrand,
    englishLegalName,
    englishBrand,
    submittedCandidate,
    contentFallback
  ]);
  return {
    companyName,
    companySearchName,
    companyAliases,
    chineseLegalName,
    englishLegalName,
    identityCandidates,
    identityConfidence: explicitName || selectedCandidate ? "high" : (contentFallback ? "medium" : "unresolved"),
    source: explicitName
      ? (chineseLegalName || englishLegalName ? "submitted-name+prospectus-cover" : "submitted-name")
      : (selectedCandidate ? "prospectus-cover" : (contentFallback ? "prospectus-body" : "unresolved"))
  };
}

function collectProspectusCompanyIdentityCandidates(text = "") {
  const candidates = [];
  const lines = normalizeDocumentText(text).split("\n").map(singleLine).filter(Boolean);
  lines.forEach((rawLine, lineIndex) => {
    const chineseLine = compactChineseIdentityLine(rawLine);
    const chineseMatches = chineseLine.match(/[\u3400-\u9fff·]{2,64}(?:股份有限公司|有限責任公司|有限责任公司|有限公司)/gu) || [];
    for (const name of chineseMatches) {
      appendIdentityCandidate(candidates, { name, language: "zh", rawLine, lineIndex });
    }
    const englishMatches = collectEnglishLegalNames(rawLine);
    for (const name of englishMatches) {
      appendIdentityCandidate(candidates, { name, language: "en", rawLine, lineIndex });
    }
  });
  return candidates.sort((left, right) => right.score - left.score || left.lineIndex - right.lineIndex);
}

function collectEnglishLegalNames(line = "") {
  const names = [];
  const segments = singleLine(line).split(/[|｜:：;；•]/u).map(singleLine).filter(Boolean);
  const expression = new RegExp(String.raw`[A-Z][A-Za-z0-9&.'() -]{1,96}?${ENGLISH_LEGAL_SUFFIX_PATTERN}(?=$|[^A-Za-z])`, "g");
  for (const segment of segments) {
    for (const match of segment.matchAll(expression)) names.push(singleLine(match[0]));
  }
  return names;
}

function appendIdentityCandidate(candidates, candidate) {
  const name = singleLine(candidate.name);
  if (!isUsableProspectusCompanyName(name)) return;
  if (candidates.some((item) => normalizeIdentityText(item.name) === normalizeIdentityText(name))) return;
  candidates.push({
    name,
    language: candidate.language,
    lineIndex: candidate.lineIndex,
    exactLine: normalizeIdentityText(candidate.rawLine) === normalizeIdentityText(name),
    score: scoreIdentityCandidate({ ...candidate, name })
  });
}

function scoreIdentityCandidate({ name = "", language = "", rawLine = "", lineIndex = 0 } = {}) {
  const exactLine = normalizeIdentityText(rawLine) === normalizeIdentityText(name);
  const brand = language === "zh" ? toChineseBrandName(name) : toEnglishBrandName(name);
  return (language === "zh" ? 120 : 110)
    + (exactLine ? 35 : 0)
    + Math.max(0, 20 - Math.min(Number(lineIndex || 0), 20))
    + Math.min(12, normalizeIdentityText(brand).length);
}

function compactChineseIdentityLine(value = "") {
  return singleLine(value).replace(/(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/gu, "");
}

function isChineseLegalBoilerplate(value = "") {
  return /(交易所|結算|证券|證券|期貨|注册處|註冊處)/u.test(value)
    || GENERIC_CHINESE_IDENTITY_PATTERN.test(value);
}

function isUsableSubmittedCompanyName(value = "") {
  const name = singleLine(value);
  if (!name || name.length > 120) return false;
  return !/(招股書|招股书|分析|報告|报告|解讀|解读|上市申請|上市申请|IPO)/iu.test(name)
    && isUsableProspectusCompanyName(name);
}

function isUsableProspectusCompanyName(value = "") {
  const name = singleLine(value);
  if (!name || name.length > 120) return false;
  if (NON_ISSUER_NAMES.has(name) || isChineseLegalBoilerplate(name)) return false;
  if (GENERIC_ENGLISH_IDENTITY_PATTERN.test(name)) return false;
  if (/(Stock Exchange|Securities and Futures Commission|Clearing|Registrar)/i.test(name)) return false;
  const compact = normalizeIdentityText(name);
  if (/^(?:股份)?有限公司$/u.test(compact)) return false;
  return /[\u3400-\u9fff]/u.test(name)
    ? compact.length >= 4
    : compact.replace(/[^a-z0-9]/g, "").length >= 4;
}

function toChineseBrandName(value = "") {
  return singleLine(value)
    .replace(/^(?:北京|上海|深圳|广州|杭州|成都|苏州|南京)(?:市)?/u, "")
    .replace(/(?:股份有限公司|有限責任公司|有限责任公司|有限公司)$/u, "")
    .trim();
}

function toEnglishBrandName(value = "") {
  return singleLine(value).replace(new RegExp(String.raw`\s+${ENGLISH_LEGAL_SUFFIX_PATTERN}$`, "i"), "").trim();
}

function filterProspectusExternalSources(sources = [], metadata = {}) {
  const aliases = uniqueNames([
    metadata.companySearchName,
    metadata.companyName,
    ...(Array.isArray(metadata.companyAliases) ? metadata.companyAliases : [])
  ]).filter(isReliableAlias);
  if (!aliases.length) return [];
  return (Array.isArray(sources) ? sources : []).filter((source) => (
    source?.sourceScope === "industry"
      ? isUsableIndustryContextSource(source)
      : sourceMatchesAliases(source, aliases)
  ));
}

function sourceMatchesAliases(source = {}, aliases = []) {
  const haystack = normalizeIdentityText([
    source.title,
    source.snippet,
    source.summary,
    source.searchSummary,
    source.url
  ].filter(Boolean).join("\n"));
  return aliases.some((alias) => haystack.includes(normalizeIdentityText(alias)));
}

function normalizeIdentityText(value = "") {
  return toSimplifiedChinese(value).normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

function resolveProspectusSearchIdentity(metadata = {}) {
  const submittedName = singleLine(metadata.submittedCompanyName);
  const candidate = submittedName || singleLine(metadata.companySearchName) || singleLine(metadata.companyName);
  const primaryName = normalizeSearchName(candidate);
  return {
    primaryName,
    aliases: uniqueNames([
      primaryName,
      metadata.companySearchName,
      metadata.companyName,
      ...(Array.isArray(metadata.companyAliases) ? metadata.companyAliases : [])
    ].map(normalizeSearchName))
  };
}

function normalizeSearchName(value = "") {
  const simplified = toSimplifiedChinese(singleLine(value));
  if (/[\u3400-\u9fff]/u.test(simplified)) return toChineseBrandName(simplified) || simplified;
  return toEnglishBrandName(simplified) || simplified;
}

function isUsableIndustryContextSource(source = {}) {
  return Boolean(singleLine(source.url) && singleLine(source.title || source.snippet || source.summary));
}

function isReliableAlias(value = "") {
  const compact = normalizeIdentityText(value);
  if (/^[\u3400-\u9fff]+$/u.test(compact)) return compact.length >= 4;
  return compact.replace(/[^a-z0-9]/g, "").length >= 5;
}

function uniqueNames(values = []) {
  return Array.from(new Set(values.map(singleLine).filter(Boolean)));
}

module.exports = {
  collectProspectusCompanyIdentityCandidates,
  extractProspectusCompanyIdentity,
  filterProspectusExternalSources,
  isUsableProspectusCompanyName,
  resolveProspectusSearchIdentity,
  sourceMatchesAliases,
  toChineseBrandName,
  toEnglishBrandName
};
