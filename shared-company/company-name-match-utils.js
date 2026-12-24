const {
  generateCompanyAliases,
  normalizeCompanyAliases,
  normalizeCompanyLookupName
} = require("./company-alias-utils.js");
const { toSimplifiedChinese } = require("../shared/chinese-text-normalizer.js");

const ASCII_COMPANY_SUFFIX_PATTERN = /^(?:ai|inc|incorporated|corp|corporation|co|company|ltd|limited|llc|plc|group|holdings?|technolog(?:y|ies)|systems?|labs?|laboratories|software)$/i;
const DOMAIN_SHAPED_NAME_PATTERN = /^(?:https?:\/\/|www\.)|^[a-z0-9-]+(?:\.[a-z0-9-]+)+\/?$/i;

function documentMatchesEntryCompany(text, entry) {
  const haystack = normalizeCompanyCompareText(text);
  const rawText = String(text || "").toLowerCase();
  return companyNamesForEntry(entry).some((name) => {
    if (isDomainShapedCompanyName(name)) return rawText.includes(String(name).toLowerCase());
    const key = normalizeCompanyCompareText(name);
    return key.length >= 2 && haystack.includes(key);
  });
}

function companyNamesEquivalentOrNested(name, entry) {
  return companyNamesForEntry(entry).some((entryName) => companyNamesExactOrSafeNested(name, entryName));
}

function companyNamesExactOrSafeNested(left, right) {
  const normalizedLeft = normalizeCompanyCompareText(left);
  const normalizedRight = normalizeCompanyCompareText(right);
  if (!normalizedLeft || !normalizedRight) return false;
  if (normalizedLeft === normalizedRight) return true;
  if (isDomainShapedCompanyName(left) || isDomainShapedCompanyName(right)) return false;
  if (normalizedRight.startsWith(normalizedLeft)) {
    return ASCII_COMPANY_SUFFIX_PATTERN.test(normalizedRight.slice(normalizedLeft.length));
  }
  if (normalizedLeft.startsWith(normalizedRight)) {
    return ASCII_COMPANY_SUFFIX_PATTERN.test(normalizedLeft.slice(normalizedRight.length));
  }
  return false;
}

function companyNamesBrandOrLegalEquivalent(left, right) {
  if (companyNamesExactOrSafeNested(left, right)) return true;
  const normalizedLeft = normalizeBrandLegalText(left);
  const normalizedRight = normalizeBrandLegalText(right);
  if (!normalizedLeft || !normalizedRight) return false;
  const shorter = normalizedLeft.length <= normalizedRight.length ? normalizedLeft : normalizedRight;
  const longer = shorter === normalizedLeft ? normalizedRight : normalizedLeft;
  const longerRaw = shorter === normalizedLeft ? right : left;
  if (shorter.length < 4 || isDomainShapedCompanyName(left) || isDomainShapedCompanyName(right)) return false;
  const legalShape = /(?:公司|有限|股份|集团|Inc\.?|Incorporated|Corp\.?|Corporation|Ltd\.?|Limited|LLC|PLC)$/i;
  if (!legalShape.test(String(longerRaw || "").trim())) return false;
  return longer.includes(shorter);
}

function normalizeBrandLegalText(value) {
  return toSimplifiedChinese(value)
    .toLowerCase()
    .replace(/[^\u4e00-\u9fa5a-z0-9]/g, "")
    .replace(/(?:股份有限公司|有限责任公司|有限公司|股份有限|有限责任|责任有限|股份|有限|公司)$/g, "")
    .trim();
}

function isDomainShapedCompanyName(value) {
  return DOMAIN_SHAPED_NAME_PATTERN.test(String(value || "").trim());
}

function companyNamesForEntry(entry = {}) {
  return [
    entry.title,
    entry.companyIntroData?.basicInfo?.["公司名称"],
    ...normalizeCompanyAliases(entry.companyAliases || ""),
    ...generateCompanyAliases(entry)
  ].map((value) => String(value || "").trim()).filter(Boolean);
}

function normalizeCompanyCompareText(value) {
  const normalized = normalizeCompanyLookupName(toSimplifiedChinese(value));
  return normalized
    .replace(/(?:股份有限公司|有限责任公司|有限公司|股份有限|有限责任|责任有限|股份|有限|公司)$/g, "")
    .trim();
}

module.exports = {
  companyNamesBrandOrLegalEquivalent,
  companyNamesExactOrSafeNested,
  companyNamesEquivalentOrNested,
  documentMatchesEntryCompany,
  normalizeCompanyCompareText,
  toSimplifiedChinese
};
