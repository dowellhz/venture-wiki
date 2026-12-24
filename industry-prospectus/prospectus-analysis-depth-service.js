"use strict";

const { normalizeDocumentText } = require("../shared/document-analysis-utils.js");

const DEEP_SECTION_MIN_CHARS = Object.freeze({
  "30秒结论": 600,
  "公司定位、发展历程与管理团队": 600,
  "产品、业务模式与收入结构": 1000,
  "客户、供应商与商业质量": 800,
  "行业格局、竞争地位与市场空间": 900,
  "技术、知识产权与可复制壁垒": 1000,
  "财务表现与盈利质量": 1000,
  "现金流、营运资本与债务": 800,
  "股权结构、历史融资与上市前估值": 800,
  "IPO安排、募资用途与上市架构": 600,
  "风险、关联交易与治理问题": 800,
  "未来展望、催化剂与待核验事项": 800
});

function inspectProspectusAnalysisDepth(markdown = "", generation = {}) {
  const text = normalizeDocumentText(markdown);
  if (generation.depthProfile !== "deep") return { ok: true, applies: false };
  if (Number(generation.moduleCount || 0) < 4) return fail("深度分析缺少四个主题模块");
  const expectedPages = Number(generation.expectedMinimumEvidencePages || 0);
  if (Number(generation.uniqueEvidencePageCount || 0) < expectedPages) {
    return fail(`深度分析输入页覆盖不足：${generation.uniqueEvidencePageCount || 0}/${expectedPages}`);
  }
  if (text.length < 12000) return fail(`深度分析正文过短：${text.length}/12000`);
  const pageRefs = new Set(Array.from(text.matchAll(/(?:第\s*(\d+)\s*页|Page\s*(\d+)|P\.?\s*(\d+))/giu)).map((match) => match[1] || match[2] || match[3]));
  if (pageRefs.size < 12) return fail(`深度分析页码引用不足：${pageRefs.size}/12`);
  for (const [heading, minChars] of Object.entries(DEEP_SECTION_MIN_CHARS)) {
    const section = readSection(text, heading);
    if (section.length < minChars) return fail(`深度分析栏目过薄：${heading} ${section.length}/${minChars}`);
  }
  return { ok: true, applies: true, reportChars: text.length, pageReferenceCount: pageRefs.size };
}

function readSection(text, heading) {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)#\\s*${escaped}\\s*(?:\\n|$)`, "u").exec(text);
  if (!match) return "";
  const start = match.index + match[0].length;
  const next = text.slice(start).search(/\n#\s+/u);
  return (next >= 0 ? text.slice(start, start + next) : text.slice(start)).trim();
}

function fail(reason) {
  return { ok: false, applies: true, reason };
}

module.exports = {
  DEEP_SECTION_MIN_CHARS,
  inspectProspectusAnalysisDepth,
  readSection
};
