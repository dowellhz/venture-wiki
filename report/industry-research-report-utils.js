"use strict";

const { resolveIndustryResearchTemplate } = require("./industry-research-templates.js");
const { resolveReportQualityProfile } = require("./report-quality-policy.js");
const { createReportQualityResult, finding } = require("./report-quality-result.js");
const {
  appendReportReferenceSectionFromSources,
  normalizeReportSources
} = require("../shared/report-reference-section-service.js");
const {
  selectFinalReportBody,
  normalizeReportForStorage,
  normalizeReferenceSection,
  normalizeMathBlocks,
  inspectMarkdownMath,
  hasReferenceHeading,
  hasPendingReferenceHeading,
  referenceSectionHasUrl,
  looksAbruptlyTruncatedReport,
  extractHeadingSection,
  extractUrlsFromText,
  escapeRegExp
} = require("./markdown-report-normalization-service.js");

function normalizeIndustryReport(entryName, report) {
  const text = normalizeReportForStorage(report).trim();
  const hasSummary = /^#\s*摘要\s*$/m.test(text);
  const heading = `# 摘要\n${entryName}行业 Deep Research 结果如下，关键信息需结合引用来源复核。\n\n`;
  return hasSummary ? text : `${heading}${text}`;
}

function appendIndustryReferenceSectionFromSources(report, sources = [], options = {}) {
  return appendReportReferenceSectionFromSources(report, sources, options);
}

function inspectIndustryReportQuality(report, researchTemplate = "industry_overview", options = {}) {
  if (researchTemplate && typeof researchTemplate === "object") {
    options = researchTemplate;
    researchTemplate = options.researchTemplate || "industry_overview";
  }
  const profile = resolveReportQualityProfile(options.profile || (researchTemplate === "paper_analysis" ? "paper_publish" : "industry_publish"));
  const text = String(report || "").trim();
  const template = resolveIndustryResearchTemplate(researchTemplate);
  if (researchTemplate === "prospectus_analysis") {
    const inspect = options.prospectusQualityPolicy?.inspect;
    if (typeof inspect !== "function") {
      return buildQualityFailure("domain_quality_policy_unavailable", "招股书质量策略未配置", { profile, presentSections: [] });
    }
    const quality = inspect(text);
    if (!quality.ok) {
      return buildQualityFailure("prospectus_quality_failed", quality.reason, { profile, presentSections: quality.presentSections });
    }
    return createReportQualityResult({ ok: true, profile: profile.key, presentSections: quality.presentSections });
  }
  const presentSections = template.sections.filter((section) => {
    const pattern = new RegExp(`^#{1,6}\\s+${escapeRegExp(section)}\\s*$`, "m");
    return pattern.test(text);
  });
  if (text.length < 800) {
    return buildQualityFailure("report_too_short", "报告正文过短", { profile, presentSections });
  }
  const requiredCount = Math.min(6, template.sections.length);
  if (presentSections.length < requiredCount) {
    return buildQualityFailure("required_sections_missing", `标准章节不足：${presentSections.length}/${template.sections.length}`, { profile, presentSections });
  }
  if (!hasReferenceHeading(text) && !hasPendingReferenceHeading(text)) {
    return buildQualityFailure("reference_section_missing", "缺少参考来源章节", { profile, presentSections });
  }
  if (hasReferenceHeading(text) && !referenceSectionHasUrl(text)) {
    return buildQualityFailure("formal_reference_url_missing", "正式参考来源缺少 URL", { profile, presentSections });
  }
  if (looksAbruptlyTruncatedReport(text)) {
    return buildQualityFailure("report_looks_truncated", "报告疑似被截断", { profile, presentSections });
  }
  return createReportQualityResult({ ok: true, profile: profile.key, presentSections });
}

function buildQualityFailure(code, message, { profile, presentSections = [] } = {}) {
  const severity = profile.strict ? "error" : "warn";
  return createReportQualityResult({
    ok: severity !== "error",
    profile: profile.key,
    presentSections,
    findings: [finding(code, message, { severity, legacy: profile.legacyWarningOnly })]
  });
}

function normalizeIndustryResearchSources(sources = []) {
  return normalizeReportSources(sources);
}

function normalizeMarkdownReportLayout(report) {
  return normalizeReportForStorage(report, { selectFinalBody: false });
}

module.exports = {
  normalizeIndustryReport,
  appendIndustryReferenceSectionFromSources,
  inspectIndustryReportQuality,
  normalizeIndustryResearchSources,
  normalizeMarkdownReportLayout,
  normalizeMarkdownMathBlocks: normalizeMathBlocks,
  normalizeReferenceSectionLineBreaks: normalizeReferenceSection,
  selectFinalResearchReportSegment: selectFinalReportBody,
  inspectMarkdownMath,
  extractHeadingSection,
  extractUrlsFromText
};
