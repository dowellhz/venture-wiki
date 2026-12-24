"use strict";

const { isFinancingFieldDump } = require("./company-financing-field-dump.js");

const COMPANY_INTRO_HEADING_RE = /\b\d{1,2}[.、]\s*(?:一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)/g;

function inspectCompanyIntroSection(entry = {}, { profile = "" } = {}) {
  const introSection = clean(entry.sections?.公司简介);
  if (!introSection) return [];
  const findings = [];
  const severity = isRadarQualityProfile(profile) ? "warn" : "error";
  if (isCompanyIntroTemplateDump(introSection)) {
    findings.push(buildFinding(severity, "company_intro_section_template_dump", "公司简介栏目混入完整模板", "sections.公司简介 应只包含一到两段公司介绍，不能把一句话简介、基本信息、创始团队等整套模板压成一段。"));
  }
  if (isFinancingFieldDump(introSection)) {
    findings.push(buildFinding(severity, "company_intro_section_financing_field_dump", "公司简介栏目混入融资字段串", "sections.公司简介 应描述公司业务和定位，不能使用公司名称、融资日期、融资轮次、融资金额、投资方等融资事件字段串。"));
  }
  return findings;
}

function isCompanyIntroTemplateDump(value = "") {
  const introSection = clean(value);
  if (!introSection) return false;
  return (introSection.match(COMPANY_INTRO_HEADING_RE) || []).length >= 2;
}

function isRadarQualityProfile(profile = "") {
  return ["financing_radar", "us_company_radar"].includes(String(profile || "").trim());
}

function buildFinding(severity, category, title, message) {
  return { severity, category, title, message };
}

function clean(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  inspectCompanyIntroSection,
  isCompanyIntroTemplateDump
};
