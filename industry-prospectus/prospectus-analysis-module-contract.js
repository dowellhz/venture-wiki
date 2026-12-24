"use strict";

const { Result } = require("../shared/result.js");
const {
  findProspectusSectionByKey,
  matchProspectusSection
} = require("./prospectus-report-contract.js");

const PROSPECTUS_MODULE_OUTPUT_VERSION = "prospectus_module_sections_v1";

function describeProspectusModuleOutput(definition = {}) {
  return {
    version: PROSPECTUS_MODULE_OUTPUT_VERSION,
    moduleKey: String(definition.key || ""),
    sections: resolveExpectedSections(definition).map((section) => ({
      sectionKey: section.key,
      title: section.title,
      markdown: "本栏目的分析正文；不得重复输出一级标题"
    })),
    evidencePageNumbers: "本模块实际引用的招股书页码数字数组",
    warnings: "证据不足、冲突或待核验事项数组"
  };
}

function normalizeProspectusAnalysisModule(value = {}, definition = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return Result.fail(`${definition.label || "分析模块"}未返回结构化对象`);
  }
  const expectedSections = resolveExpectedSections(definition);
  if (!expectedSections.length) return Result.fail(`${definition.label || "分析模块"}没有有效栏目契约`);
  const suppliedSections = Array.isArray(value.sections) ? value.sections : [];
  const sectionByKey = new Map();
  for (const supplied of suppliedSections) {
    const contract = resolveSuppliedSection(supplied);
    if (!contract || !expectedSections.some((section) => section.key === contract.key)) continue;
    const markdown = normalizeSectionMarkdown(supplied?.markdown || supplied?.analysis || supplied?.content, contract.title);
    if (markdown && !sectionByKey.has(contract.key)) sectionByKey.set(contract.key, markdown);
  }
  const missingSections = expectedSections.filter((section) => !sectionByKey.has(section.key));
  if (missingSections.length) {
    return Result.fail(`${definition.label || "分析模块"}缺少结构化栏目：${missingSections.map((item) => item.title).join("、")}`);
  }
  const sections = expectedSections.map((section) => ({
    sectionKey: section.key,
    title: section.title,
    markdown: sectionByKey.get(section.key)
  }));
  const report = renderProspectusAnalysisModule(sections);
  const minChars = Number(definition.minChars || 0);
  if (report.length < minChars) return Result.fail(`${definition.label || "分析模块"}输出过短：${report.length} 字符`);
  return Result.ok({
    version: PROSPECTUS_MODULE_OUTPUT_VERSION,
    moduleKey: String(definition.key || ""),
    sections,
    report,
    evidencePageNumbers: normalizePageNumbers(value.evidencePageNumbers),
    warnings: normalizeStringList(value.warnings)
  });
}

function renderProspectusAnalysisModule(sections = []) {
  return sections.map((section) => `# ${section.title}\n\n${section.markdown}`).join("\n\n").trim();
}

function resolveExpectedSections(definition = {}) {
  return (Array.isArray(definition.sections) ? definition.sections : [])
    .map((title) => matchProspectusSection(title))
    .filter(Boolean);
}

function resolveSuppliedSection(section = {}) {
  const byKey = findProspectusSectionByKey(String(section?.sectionKey || section?.key || "").trim());
  return byKey || matchProspectusSection(section?.title || "");
}

function normalizeSectionMarkdown(value, title) {
  const text = String(value || "").trim();
  if (!text) return "";
  const firstLineEnd = text.indexOf("\n");
  const firstLine = (firstLineEnd >= 0 ? text.slice(0, firstLineEnd) : text).trim();
  if (firstLine === `# ${title}` || firstLine === `#${title}`) {
    return text.slice(firstLineEnd >= 0 ? firstLineEnd + 1 : text.length).trim();
  }
  return text;
}

function normalizePageNumbers(values) {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value > 0)))
    .sort((left, right) => left - right);
}

function normalizeStringList(values) {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean)));
}

module.exports = {
  PROSPECTUS_MODULE_OUTPUT_VERSION,
  describeProspectusModuleOutput,
  normalizeProspectusAnalysisModule,
  renderProspectusAnalysisModule
};
