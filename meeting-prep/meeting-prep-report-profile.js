"use strict";

const INDUSTRY_REPORT_SECTIONS = Object.freeze([
  "执行摘要与核心结论",
  "研究对象与实体核验",
  "公司、产品与商业模式",
  "创始人与核心团队",
  "技术路线、能力边界与成熟度",
  "市场定义、规模与增长驱动",
  "产业链、客户需求与价值捕获",
  "竞争格局与可比公司",
  "论文、开源项目与研究成果",
  "融资、经营进展与近期动态",
  "关键假设、风险与待核验事项",
  "会面问题与尽调清单",
  "研究路径与关键词演化",
  "参考来源"
]);

const REPORT_DEPTH_THRESHOLDS = Object.freeze({
  fatalChars: 1200,
  recommendedChars: 6000,
  minimumSections: 8
});

function buildIndustryStyleRequirements() {
  return [
    "报告定位为公司会前尽调与行业研究的结合体，不能只写公司简介。",
    "先做实体核验：区分用户陈述、公开事实、合理推断和无法核实项，并列出可能的同名实体。",
    "市场规模必须说明统计口径、地区、年份和来源；没有可靠数据时不得用相邻市场数字替代。",
    "竞争分析至少覆盖直接竞品、替代方案和潜在进入者，并比较产品、客户、商业模式、技术和阶段。",
    "技术分析要说明原理、路线差异、能力边界、成熟度、工程瓶颈和商业化距离。",
    "论文和开源项目必须核验作者或团队归属；不能仅凭姓名相似认定属于目标团队。",
    "关键判断尽量使用两个独立来源交叉验证；单一来源结论必须明确标注。",
    "结论要落到会面可验证的问题、关键指标和下一步尽调材料清单。"
  ];
}

function inspectIndustryReportDepth(report = "") {
  const text = String(report || "").trim();
  const headings = [...text.matchAll(/^#{1,6}\s+(.+)$/gm)].map((match) => match[1].trim());
  const matchedSections = INDUSTRY_REPORT_SECTIONS.filter((section) => (
    headings.some((heading) => heading === section || heading.includes(section))
  ));
  return {
    chars: text.length,
    headingCount: headings.length,
    matchedSections,
    missingSections: INDUSTRY_REPORT_SECTIONS.filter((section) => !matchedSections.includes(section)),
    abruptlyTruncated: hasAbruptEnding(text),
    tooShort: text.length < REPORT_DEPTH_THRESHOLDS.recommendedChars,
    fatallyShort: text.length < REPORT_DEPTH_THRESHOLDS.fatalChars,
    structurallyThin: matchedSections.length < REPORT_DEPTH_THRESHOLDS.minimumSections
  };
}

function hasAbruptEnding(value) {
  const text = String(value || "").trim();
  if (!text) return false;
  const lastLine = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).at(-1) || "";
  return /^#{1,6}\s+\S/.test(lastLine) || /[，、：；（(]$/.test(lastLine);
}

module.exports = {
  INDUSTRY_REPORT_SECTIONS,
  REPORT_DEPTH_THRESHOLDS,
  buildIndustryStyleRequirements,
  hasAbruptEnding,
  inspectIndustryReportDepth
};
