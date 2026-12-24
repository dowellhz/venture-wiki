"use strict";

const {
  isMissingInfoText,
  isPlaceholderOnlyText
} = require("../../../shared/no-evidence-text.js");
const {
  buildFinding,
  clean,
  isRadarQualityProfile
} = require("./company-quality-utils.js");

const CRITICAL_PLACEHOLDER_SECTIONS = new Set(["公司简介", "核心业务", "CEO", "创始团队", "商业模式"]);

function inspectPlaceholderSections(entry, findings, options = {}) {
  const badSections = Object.entries(entry.sections || {})
    .filter(([, value]) => isMissingInfoText(clean(value)))
    .map(([key]) => key);
  if (!badSections.length) return;
  const criticalSections = badSections.filter((key) => CRITICAL_PLACEHOLDER_SECTIONS.has(key));
  findings.push(buildFinding(
    isRadarQualityProfile(options.profile) ? "info" : "warn",
    "company_section_placeholder",
    "公司栏目仍有待核验占位",
    `以下栏目仍包含待核验/无资料占位：${badSections.slice(0, 6).join("、")}。`
  ));
  if (criticalSections.length && !isRadarQualityProfile(options.profile)) {
    findings.push(buildFinding(
      "warn",
      "company_critical_section_placeholder",
      "公司关键基础栏目缺少可确认信息",
      `以下关键栏目仍是待核验/无资料占位，不能自动发布：${criticalSections.slice(0, 6).join("、")}。`
    ));
  }
}

function cleanPlaceholderOnlySections(sections = {}) {
  if (!sections || typeof sections !== "object") return { changed: false, sections: sections || {} };
  let changed = false;
  const next = {};
  for (const [key, value] of Object.entries(sections)) {
    const text = clean(value);
    if (isPlaceholderOnlySection(text)) {
      changed = true;
      continue;
    }
    next[key] = value;
  }
  return { changed, sections: changed ? next : sections };
}

function isPlaceholderOnlySection(value = "") {
  const text = clean(value);
  if (!text) return false;
  return isPlaceholderOnlyText(text);
}

module.exports = {
  cleanPlaceholderOnlySections,
  inspectPlaceholderSections,
  isPlaceholderOnlySection
};
