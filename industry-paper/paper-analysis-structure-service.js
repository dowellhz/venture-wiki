"use strict";

const {
  PAPER_ANALYSIS_SECTIONS,
  PAPER_HEADING_ALIASES,
  PAPER_MECHANISM_SUBSECTIONS
} = require("./paper-interpretation-contract.js");
const { normalizeText, singleLine } = require("./paper-utils.js");

function ensurePaperAnalysisStructure(markdown = "", metadata = {}, source = {}) {
  const text = normalizePaperAnalysisHeadings(normalizeText(markdown));
  if (!text) return text;
  const presentSections = PAPER_ANALYSIS_SECTIONS.filter((section) => hasTopLevelHeading(text, section));
  if (!presentSections.length) {
    const sections = [
      `# ${PAPER_ANALYSIS_SECTIONS[0]}`,
      ensureProvenanceText(text),
      ...PAPER_ANALYSIS_SECTIONS.slice(1).flatMap((section) => [`# ${section}`, fallbackSectionText(section, metadata, source)])
    ];
    return sections.join("\n\n").trim();
  }
  return text;
}

function normalizePaperAnalysisHeadings(markdown = "") {
  return String(markdown || "").split(/\n/).map((line) => {
    const match = line.match(/^(#{1,6})\s*(.+?)\s*$/);
    if (!match) return line;
    const canonical = canonicalPaperHeading(match[2]);
    return canonical ? `# ${canonical}` : line;
  }).join("\n").trim();
}

function ensureProvenanceText(value = "") {
  const text = normalizeText(value);
  if (/(论文原文|外部资料|系统推断|行业推断)/u.test(text)) return text;
  return `论文原文事实：以下内容来自 PDF 正文或 ODR 对 PDF 的解读；外部资料补充：未找到足够可核验外部资料时，本报告不强行扩展外部背景；系统推断：低知名度或低引用论文仍可进入分析，但结论可信度需要结合 PDF 证据复核。\n\n${text}`;
}

function fallbackSectionText(section, metadata = {}, source = {}) {
  const title = singleLine(metadata.title || "该论文");
  const pageHint = source.resolvedUrl || source.originalUrl ? `来源：${source.resolvedUrl || source.originalUrl}` : "PDF 来源已归档";
  if (section === "30秒结论") {
    return `论文类型：其他（系统未稳定分类）\n\n论文原文事实：${title} 的非空正文已经保存，但模型未稳定生成一句话结论。系统推断：在回到 PDF 核验前，不应把该论文当作已验证结论。`;
  }
  if (section === "研究问题与现有缺口") {
    return `论文原文事实：系统未稳定抽取 ${title} 的研究问题、现有方法缺口和作者贡献边界；需要以 PDF 引言、相关工作和结论为准。${pageHint}`;
  }
  if (section === "核心机制与工作流程") {
    return [
      `## ${PAPER_MECHANISM_SUBSECTIONS[0]}`,
      `论文原文事实：系统未稳定抽取论文的定义、对象和核心概念。${pageHint}`,
      `## ${PAPER_MECHANISM_SUBSECTIONS[1]}`,
      "论文原文事实：系统未稳定抽取论文从输入、状态变化到输出或结论的完整链路。",
      `## ${PAPER_MECHANISM_SUBSECTIONS[2]}`,
      "论文原文事实：算法、公式、定理或证明结构需要按论文类型回到 PDF 核验；不适用的项目不视为论文缺失。",
      `## ${PAPER_MECHANISM_SUBSECTIONS[3]}`,
      "论文原文事实：理论概念与代码、接口、运行时或实验设置之间的对应关系尚未稳定抽取。"
    ].join("\n\n");
  }
  if (section === "关键结论与成立条件") {
    return [
      "| 结论 | 证据类型 | 成立条件 | 未覆盖范围 | 证据定位 |",
      "| --- | --- | --- | --- | --- |",
      `| 尚未形成可核验的论文结论 | 作者主张 | 需要回到 PDF 逐项核对 | 不得用于技术或商业决策 | ${pageHint} |`
    ].join("\n");
  }
  if (section === "证据强度与验证范围") {
    return `论文原文事实：${title} 的证明、实验、实现和案例证据尚未被稳定分级。外部资料补充：暂未找到足够可核验第三方资料时，不判断其已被独立复现。系统推断：作者主张、形式化证明、实现说明、案例观察和未来设想必须分别处理。`;
  }
  if (section === "局限、反例与未验证问题") {
    return "系统推断：当前至少需要核验结论成立假设、系统或数据边界、可能反例、失败情形、外部有效性和未完成验证；缺少这些信息不等于论文没有局限。";
  }
  if (section === "工程、行业与商业化启发") {
    return "系统推断：只有论文给出实现、真实场景或可复现证据时，才评估工程和商业化阶段；纯理论结论可以有工程启发，但不应直接写成可产品化或接近产业应用。";
  }
  if (section === "影响力与引用情况") {
    const citation = metadata.citationCount ? `引用数：${metadata.citationCount}（${metadata.citationSource || "来源未标注"}）` : "引用数：暂未获取";
    return `外部资料补充：${citation}。系统推断：引用数低或暂未获取不代表论文没有价值，但说明外部影响力证据不足，应降低结论确定性。`;
  }
  if (section === "最终评价与跟踪建议") {
    return "系统推断：建议把该论文作为待跟踪技术线索，而非已验证产业结论。后续优先跟踪代码/数据开放、第三方复现、引用变化、真实场景试点和后续版本。";
  }
  return `论文原文事实：${title} 的本栏目未在模型输出中稳定生成；系统推断：该缺口应作为低确定性信号保留，不阻断报告产出。`;
}

function hasTopLevelHeading(text, heading) {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|\\n)#\\s*${escaped}\\s*(\\n|$)`, "u").test(String(text || ""));
}

function canonicalPaperHeading(value = "") {
  const text = stripHeadingNumber(singleLine(value)
    .replace(/[：:]+$/u, "")
    .replace(/\s*[（(][^)）]*[)）]\s*$/u, ""));
  for (const section of PAPER_ANALYSIS_SECTIONS) {
    if (text === section) return section;
    if (text.startsWith(`${section}：`) || text.startsWith(`${section}:`)) return section;
  }
  if (PAPER_HEADING_ALIASES[text]) return PAPER_HEADING_ALIASES[text];
  if (/^(?:参考来源|引用来源|资料来源|来源|References)$/iu.test(text)) return "参考来源";
  if (/^(?:待核验参考|待核验来源|待验证参考|待验证来源)$/u.test(text)) return "待核验参考";
  return "";
}

function stripHeadingNumber(value = "") {
  let text = singleLine(value);
  for (let index = 0; index < 3; index += 1) {
    const next = text
      .replace(/^\s*(?:\(?\d{1,2}\)?[.．、)、-]|[一二三四五六七八九十]{1,3}[.．、)、-]|第[一二三四五六七八九十\d]{1,3}[章节节、.．-]?)\s*/u, "")
      .trim();
    if (next === text) break;
    text = next;
  }
  return text;
}

module.exports = {
  ensurePaperAnalysisStructure,
  normalizePaperAnalysisHeadings
};
