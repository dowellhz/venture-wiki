"use strict";

const { normalizeText } = require("./paper-utils.js");
const {
  PAPER_INTERPRETATION_CONTRACT_VERSION,
  PAPER_ANALYSIS_SECTIONS,
  PAPER_MECHANISM_SUBSECTIONS
} = require("./paper-interpretation-contract.js");
const { buildPaperInterpretationSnapshot } = require("./paper-interpretation-snapshot.js");

const TECHNICAL_DEPTH_CHECKS = [
  { key: "concept", pattern: /核心概念|定义|对象|状态|输入|输出|问题/i },
  { key: "flow", pattern: /工作链路|数据流|控制流|训练|推理|pipeline|工作流|步骤|状态变化/i },
  { key: "formal", pattern: /算法|伪代码|公式|定理|证明|假设|不变量|复杂度|目标函数|loss|指标/i },
  { key: "implementation", pattern: /理论到实现|架构|模块|组件|系统|接口|运行时|工程|部署|复现/i },
  { key: "validation", pattern: /实验|baseline|基线|对照|benchmark|评测|消融|案例|形式化证明|验证/i },
  { key: "boundary", pattern: /未披露|未覆盖|不适用|局限|边界|代价|反例|可复现/i }
];

const WRITING_INSTRUCTION_PATTERNS = Object.freeze([
  { code: "research_question_list", pattern: /(?:具体)?研究问题清单/u },
  { code: "writing_instructions", pattern: /(?:报告)?撰写指引|写作指南|写作框架/u },
  { code: "internal_contract", pattern: /报告契约|论文解读契约/u },
  { code: "writer_todo", pattern: /待撰写|本清单以/u }
]);

const CONTEXTUAL_WRITING_INSTRUCTIONS = Object.freeze([
  { code: "coverage_check", pattern: /覆盖检查|评分标准|验收标准/u },
  { code: "hard_requirements", pattern: /硬性要求/u },
  { code: "research_subproblem", pattern: /研究子问题/u }
]);

const WRITING_META_CONTEXT_PATTERN = /本报告|本清单|本文档|写作者|写作|撰写|输出|成品|栏目|章节/u;

const FALLBACK_COPY_PATTERN = /系统未稳定(?:抽取|生成|分类)|本栏目未在模型输出中稳定生成/u;

function createPaperQualityGateService() {
  return { inspectPaperAnalysisQuality };
}

function inspectPaperAnalysisQuality(markdown = "") {
  const text = normalizeText(markdown);
  if (text.length < 500) return fail("论文解读过短");
  const writingStyleIssues = inspectPaperWritingStyle(text);
  if (writingStyleIssues.length) {
    return fail("论文解读混入研究计划或写作指令", { writingStyleIssues });
  }
  if (FALLBACK_COPY_PATTERN.test(text)) {
    return fail("论文解读仍含自动补位文本", { writingStyleIssues: ["deterministic_fallback"] });
  }
  const warnings = [];
  const snapshot = buildPaperInterpretationSnapshot(text);
  const presentSections = PAPER_ANALYSIS_SECTIONS.filter((section) => hasHeading(text, section));
  const missingSections = PAPER_ANALYSIS_SECTIONS.filter((section) => !presentSections.includes(section));
  if (presentSections.length < PAPER_ANALYSIS_SECTIONS.length) {
    warnings.push("论文解读缺少部分核心栏目，已按有限资料报告处理");
  }
  if (!/(^|\n)#\s*(参考来源|待核验参考)\s*(\n|$)/u.test(text)) return fail("缺少参考来源章节", { presentSections });
  if (/(^|\n)#\s*参考来源\s*(\n|$)/u.test(text) && !/https?:\/\/[^\s)）]+/i.test(sectionAfterHeading(text, "参考来源"))) {
    warnings.push("正式参考来源缺少 URL，应作为待核验参考处理");
  }
  if (!/(页码|第\s*\d+\s*页|Page\s+\d+|https?:\/\/|PDF|论文未披露|无法从\s*PDF\s*判断)/iu.test(text)) {
    return fail("关键结论缺少页码或外部来源证据", { presentSections });
  }
  const technicalDepth = inspectTechnicalDepth(sectionAfterHeading(text, "核心机制与工作流程"));
  if (!technicalDepth.ok) {
    warnings.push("核心机制分析深度有限，应按论文类型补充定义、链路、证明/实验或实现边界");
  }
  if (!snapshot.paperType) warnings.push("未按解读契约标注论文类型");
  if (!snapshot.claims.length) warnings.push("关键结论缺少结构化证据矩阵，无法逐项核对成立条件和未覆盖范围");
  const missingMechanismSubsections = PAPER_MECHANISM_SUBSECTIONS
    .filter((section) => !hasSubheading(sectionAfterHeading(text, "核心机制与工作流程"), section));
  if (missingMechanismSubsections.length) warnings.push("核心机制栏目缺少契约规定的二级结构");
  if (looksTruncated(text)) return fail("论文解读疑似截断", { presentSections });
  return {
    ok: true,
    presentSections,
    missingSections,
    warnings,
    contractVersion: PAPER_INTERPRETATION_CONTRACT_VERSION,
    paperType: snapshot.paperType,
    claimCount: snapshot.claims.length,
    evidenceTypes: snapshot.evidenceTypes,
    writingStyleIssues,
    missingMechanismSubsections,
    missingTechnicalAspects: technicalDepth.missing,
    technicalAspects: technicalDepth.present
  };
}

function hasSubheading(text, heading) {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|\\n)##\\s*${escaped}\\s*(\\n|$)`, "u").test(text);
}

function fail(reason, payload = {}) {
  return {
    ok: false,
    reason,
    presentSections: payload.presentSections || [],
    missingSections: payload.missingSections || [],
    warnings: payload.warnings || [],
    writingStyleIssues: payload.writingStyleIssues || [],
    missingTechnicalAspects: payload.missingTechnicalAspects || [],
    technicalAspects: payload.technicalAspects || []
  };
}

function inspectPaperWritingStyle(text = "") {
  const value = String(text || "");
  const strictIssues = WRITING_INSTRUCTION_PATTERNS
    .filter((item) => item.pattern.test(value))
    .map((item) => item.code);
  const contextualIssues = CONTEXTUAL_WRITING_INSTRUCTIONS
    .filter((item) => value.split(/\r?\n/u).some((line) => (
      item.pattern.test(line) && WRITING_META_CONTEXT_PATTERN.test(line)
    )))
    .map((item) => item.code);
  return [...strictIssues, ...contextualIssues];
}

function hasHeading(text, heading) {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s*\/\s*/g, "\\s*/\\s*");
  return new RegExp(`(^|\\n)#\\s*${escaped}\\s*(\\n|$)`, "u").test(text);
}

function sectionAfterHeading(text, heading) {
  const pattern = new RegExp(`(^|\\n)#\\s*${heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*(\\n|$)`, "u");
  const match = pattern.exec(text);
  if (!match) return "";
  const start = match.index + match[0].length;
  const next = text.slice(start).search(/\n#\s+/u);
  return next >= 0 ? text.slice(start, start + next) : text.slice(start);
}

function inspectTechnicalDepth(section = "") {
  const present = TECHNICAL_DEPTH_CHECKS
    .filter((check) => check.pattern.test(section))
    .map((check) => check.key);
  const missing = TECHNICAL_DEPTH_CHECKS
    .filter((check) => !present.includes(check.key))
    .map((check) => check.key);
  return {
    ok: present.length >= 5,
    present,
    missing
  };
}

function looksTruncated(text) {
  if (lastTopLevelHeadingIsReference(text)) return false;
  const tail = text.trim().split("\n").map((line) => line.trim()).filter(Boolean).pop() || "";
  if (/https?:\/\/[^\s)）]+$/i.test(tail)) return false;
  if (/[,，;；:：、]$/u.test(tail)) return true;
  if (/^(?:\d+\.|[-*])\s*$/u.test(tail)) return true;
  return /(?:因为|由于|包括|例如|以及|并且|但是|同时|如果|通过)$/u.test(tail);
}

function lastTopLevelHeadingIsReference(text) {
  const headings = Array.from(String(text || "").matchAll(/^#\s*(.+?)\s*$/gm));
  const last = headings.at(-1)?.[1] || "";
  return /^(?:参考来源|引用来源|资料来源|待核验参考|待核验来源|待验证参考|待验证来源)$/u.test(last.trim());
}

module.exports = {
  PAPER_ANALYSIS_SECTIONS,
  createPaperQualityGateService,
  inspectPaperAnalysisQuality,
  inspectPaperWritingStyle,
  inspectTechnicalDepth
};
