"use strict";

const { normalizeCompanyIntroData } = require("../../model/company-intro-schema.js");
const {
  buildFinding,
  clean,
  getCompanyName
} = require("./company-quality-utils.js");

function inspectBasicInfoSync(entry, findings, suggestions) {
  const basicInfo = entry.companyIntroData?.basicInfo || {};
  if (clean(basicInfo.CEO)) return;
  const candidate = extractCeoCandidate(entry);
  if (!candidate) return;
  findings.push(buildFinding(
    "warn",
    "basic_info_missing_ceo_from_sections",
    "公司基本信息缺少 CEO",
    `正文 CEO/创始团队栏目已出现「${candidate}」，但 companyIntroData.basicInfo.CEO 为空。`
  ));
  suggestions.push({ field: "companyIntroData.basicInfo.CEO", value: candidate, reason: "从 CEO/创始团队栏目回填基本信息" });
}

function extractCeoCandidate(entry = {}) {
  const options = {
    companyName: getCompanyName(entry),
    title: entry.title
  };
  const ceoSection = clean(entry.sections?.CEO);
  if (ceoSection) return extractCeoName(ceoSection, options);
  const foundingTeam = clean(entry.companyIntroData?.foundingTeam?.content || entry.sections?.创始团队);
  if (!/(?:CEO|首席执行官)/i.test(foundingTeam)) return "";
  return extractCeoName(foundingTeam, options);
}

function extractCeoName(value = "", options = {}) {
  const companyName = clean(options.companyName || options.title || "");
  const normalized = normalizeCompanyIntroData({
    basicInfo: {
      ...(companyName ? { 公司名称: companyName } : {}),
      CEO: value
    }
  }, {
    title: options.title || companyName,
    companyName
  });
  const normalizedName = clean(normalized.basicInfo?.CEO || "");
  if (normalizedName) return normalizedName;
  const explicitAfterTitle = clean(value).match(/(?:创始人兼\s*(?:CEO|首席执行官)|CEO|首席执行官)\s*(?:为|是|:|：)\s*([\u4e00-\u9fa5]{2,4})(?=[，,。；;\s]|$)/i);
  return clean(explicitAfterTitle?.[1] || "");
}

module.exports = {
  extractCeoCandidate,
  extractCeoName,
  inspectBasicInfoSync
};
