"use strict";

const { normalizeReportVariant } = require("./weekly-financing-region.js");
const { AI_RESEARCH_HEADINGS } = require("./weekly-financing-variant-registry.js");
const {
  getIndustryResearchProfile,
  inspectFinalReportArtifact
} = require("../financing-analysis/public.js");

function inspectWeeklyResearchReport(report = "", options = {}) {
  const text = String(report || "");
  const required = getRequiredWeeklyResearchHeadings(options);
  const headingKeys = extractWeeklyResearchHeadingKeys(text);
  const currentMissing = findMissingHeadingKeys(headingKeys, required);
  const legacyRequired = getLegacyRequiredWeeklyResearchHeadings(options);
  const legacyMissing = findMissingHeadingKeys(headingKeys, legacyRequired);
  const missing = legacyMissing.length === 0 ? [] : currentMissing;
  const mixedVersionHeadings = currentMissing.length === 0
    ? legacyRequired.filter((heading) => (
        !required.some((current) => normalizeWeeklyResearchHeadingKey(current) === normalizeWeeklyResearchHeadingKey(heading))
        && headingKeys.has(normalizeWeeklyResearchHeadingKey(heading))
      ))
    : [];
  const forbidden = [...getForbiddenWeeklyResearchHeadings(options), ...mixedVersionHeadings]
    .filter((heading) => headingKeys.has(normalizeWeeklyResearchHeadingKey(heading)));
  const hasUrl = /https?:\/\//i.test(text);
  const missingCitations = findMissingResearchCitations(text);
  const finalArtifact = inspectFinalReportArtifact(text, options.generation);
  const warnings = [
    ...inspectWeeklyResearchStructureWarnings(text, options),
    ...(missingCitations.length
      ? [`存在未绑定外部 URL 的引用：${missingCitations.map((number) => `[${number}]`).join("、")}`]
      : [])
  ];
  return {
    ok: missing.length === 0 && forbidden.length === 0 && hasUrl && finalArtifact.ok,
    missingHeadings: missing,
    forbiddenHeadings: forbidden,
    hasUrl,
    missingCitations,
    artifactFindings: finalArtifact.blockingFindings,
    warnings,
    reason: !finalArtifact.ok
      ? finalArtifact.reason
      : missing.length
      ? `缺少章节：${missing.join("、")}`
      : forbidden.length
        ? `包含不应出现的章节：${forbidden.join("、")}`
        : !hasUrl
          ? "缺少参考来源 URL"
          : ""
  };
}

function normalizeWeeklyResearchReportHeadings(report = "") {
  let text = String(report || "").trim();
  if (!text) return "";
  const canonicalHeadings = new Map(ALL_WEEKLY_RESEARCH_HEADINGS
    .map((heading) => [normalizeWeeklyResearchHeadingKey(heading), heading]));
  text = text.split("\n").map((line) => {
    const match = line.match(/^\s*#{1,6}\s+(?:#\s*)?(.+?)\s*#*\s*$/);
    if (!match) return line;
    const canonical = canonicalHeadings.get(normalizeWeeklyResearchHeadingKey(match[1]));
    return canonical ? `# ${canonical}` : line;
  }).join("\n");
  text = mergeAiSupplementalSections(text);
  return normalizeWeeklyResearchReportReferences(text);
}

function mergeAiSupplementalSections(report = "") {
  const currentHeadings = getIndustryResearchProfile({ cadence: "weekly", variant: "ai" }).headings;
  const headingKeys = extractWeeklyResearchHeadingKeys(report);
  if (findMissingHeadingKeys(headingKeys, currentHeadings).length > 0) return report;

  return [
    {
      source: "数据偏差与待核验",
      target: "行业边界与样本质量",
      supplementalHeading: "数据偏差补充"
    },
    {
      source: "投资含义与反向证据",
      target: "反向证据与证伪指标",
      supplementalHeading: "补充投资含义与反向证据"
    }
  ].reduce(mergeTopLevelSection, report);
}

function mergeTopLevelSection(report, mapping) {
  const lines = String(report || "").split("\n");
  const sourceIndex = findTopLevelHeadingIndex(lines, mapping.source);
  if (sourceIndex < 0) return report;
  const sourceEnd = findNextTopLevelHeadingIndex(lines, sourceIndex + 1);
  const body = lines.slice(sourceIndex + 1, sourceEnd);
  lines.splice(sourceIndex, sourceEnd - sourceIndex);

  const targetIndex = findTopLevelHeadingIndex(lines, mapping.target);
  if (targetIndex < 0) return report;
  const targetEnd = findNextTopLevelHeadingIndex(lines, targetIndex + 1);
  const supplemental = ["", `## ${mapping.supplementalHeading}`, ...body];
  lines.splice(targetEnd, 0, ...supplemental);
  return lines.join("\n");
}

function findTopLevelHeadingIndex(lines = [], heading = "") {
  const key = normalizeWeeklyResearchHeadingKey(heading);
  return lines.findIndex((line) => {
    const match = line.match(/^#\s+(.+?)\s*#*\s*$/);
    return match && normalizeWeeklyResearchHeadingKey(match[1]) === key;
  });
}

function findNextTopLevelHeadingIndex(lines = [], fromIndex = 0) {
  const offset = lines.slice(fromIndex).findIndex((line) => /^#\s+/.test(line));
  return offset < 0 ? lines.length : fromIndex + offset;
}

function normalizeWeeklyResearchReportReferences(report = "") {
  return String(report || "").replace(
    /^[\t ]*(?:-[\t ]*)?\[(\d+)\][\t ]*(.+?)[\t ]*[：:][\t ]*((?:https?:\/\/|wiki:\/\/)\S+)[\t ]*$/gm,
    (_match, number, title, url) => `- [${number}] [${title.trim()}](${url.trim()})`
  );
}

const REQUIRED_WEEKLY_RESEARCH_HEADINGS = [
  "摘要",
  "海外大额融资Top 10",
  "中国大额融资Top 10",
  "海外Seed和A轮创业动向",
  "中国Seed和A轮创业动向",
  "国内与海外投资趋势对比",
  "专题方向与机构信号",
  "风险与待核验信息",
  "参考来源"
];

const REQUIRED_OVERSEAS_WEEKLY_RESEARCH_HEADINGS = [
  "摘要",
  "海外大额融资Top 10",
  "海外Seed和A轮创业动向",
  "海外投资趋势分析",
  "专题方向与机构信号",
  "风险与待核验信息",
  "参考来源"
];

const REQUIRED_CN_WEEKLY_RESEARCH_HEADINGS = [
  "摘要",
  "中国大额融资Top 10",
  "中国Seed和A轮创业动向",
  "中国投资趋势分析",
  "专题方向与机构信号",
  "风险与待核验信息",
  "参考来源"
];

const REQUIRED_HEALTHCARE_WEEKLY_RESEARCH_HEADINGS = [
  "摘要",
  "中国医疗融资公司",
  "海外医疗融资公司",
  "医疗细分赛道分析",
  "国内与海外医疗投资对比",
  "重点公司观察",
  "风险与待核验信息",
  "参考来源"
];

const LEGACY_AI_RESEARCH_HEADINGS = [
  "摘要",
  "中国AI融资与公司动态",
  "海外AI融资与公司动态",
  "模型、基础设施与应用层信号",
  "技术路线与产品趋势",
  "国内外资本和商业化对比",
  "重点公司观察",
  "投资含义与反向证据",
  "风险与待核验信息",
  "参考来源"
];

const LEGACY_TASK_HEADINGS = ["下周跟踪清单", "值得继续跟踪的问题"];

const ALL_WEEKLY_RESEARCH_HEADINGS = Array.from(new Set([
  ...REQUIRED_WEEKLY_RESEARCH_HEADINGS,
  ...REQUIRED_OVERSEAS_WEEKLY_RESEARCH_HEADINGS,
  ...REQUIRED_CN_WEEKLY_RESEARCH_HEADINGS,
  ...REQUIRED_HEALTHCARE_WEEKLY_RESEARCH_HEADINGS,
  ...AI_RESEARCH_HEADINGS,
  ...getIndustryResearchProfile({ cadence: "weekly", variant: "compare" }).headings,
  ...getIndustryResearchProfile({ cadence: "weekly", variant: "ai" }).headings,
  ...LEGACY_AI_RESEARCH_HEADINGS,
  ...LEGACY_TASK_HEADINGS
]));

function getRequiredWeeklyResearchHeadings(options = {}) {
  const variant = normalizeReportVariantForResearch(options);
  return getIndustryResearchProfile({ cadence: "weekly", variant }).headings;
}

function getLegacyRequiredWeeklyResearchHeadings(options = {}) {
  const variant = normalizeReportVariantForResearch(options);
  if (variant === "overseas") return REQUIRED_OVERSEAS_WEEKLY_RESEARCH_HEADINGS;
  if (variant === "cn") return REQUIRED_CN_WEEKLY_RESEARCH_HEADINGS;
  if (variant === "healthcare") return REQUIRED_HEALTHCARE_WEEKLY_RESEARCH_HEADINGS;
  if (variant === "ai") return AI_RESEARCH_HEADINGS;
  return REQUIRED_WEEKLY_RESEARCH_HEADINGS;
}

function findMissingHeadingKeys(headingKeys, headings = []) {
  return headings.filter((heading) => !headingKeys.has(normalizeWeeklyResearchHeadingKey(heading)));
}

function getForbiddenWeeklyResearchHeadings(options = {}) {
  const variant = normalizeReportVariantForResearch(options);
  const variantHeadings = variant === "overseas"
    ? ["中国大额融资Top 10", "中国Seed和A轮创业动向", "中国投资趋势分析", "国内与海外投资趋势对比"]
    : variant === "cn"
      ? ["海外大额融资Top 10", "海外Seed和A轮创业动向", "海外投资趋势分析", "国内与海外投资趋势对比"]
      : variant === "ai"
        ? [
            "海外大额融资Top 10",
            "中国大额融资Top 10",
            "海外Seed和A轮创业动向",
            "中国Seed和A轮创业动向",
            ...LEGACY_AI_RESEARCH_HEADINGS
          ]
        : variant === "healthcare"
        ? ["海外大额融资Top 10", "中国大额融资Top 10", "海外Seed和A轮创业动向", "中国Seed和A轮创业动向"]
        : [];
  return [...variantHeadings, ...LEGACY_TASK_HEADINGS];
}

function inspectWeeklyResearchStructureWarnings(report = "", options = {}) {
  if (normalizeReportVariantForResearch(options) !== "ai") return [];
  const brief = extractWeeklyResearchSection(report, "本周核心行业判断");
  const warnings = [];
  if (brief && (brief.length < 600 || brief.length > 900)) {
    warnings.push(`本周核心行业判断为 ${brief.length} 字，建议控制在 600—900 字`);
  }
  const evidence = extractWeeklyResearchSection(report, "战略群组与公司证据");
  if (evidence && !/\|\s*公司\s*\|/.test(evidence)) warnings.push("战略群组与公司证据建议使用可快速扫描的证据表格");
  if (brief && !/(新增|增强|减弱|延续|证伪|首次建立基线)/u.test(report)) {
    warnings.push("核心行业判断未标明相对上一期的判断状态");
  }
  return warnings;
}

function extractWeeklyResearchSection(report = "", heading = "") {
  const key = normalizeWeeklyResearchHeadingKey(heading);
  const lines = String(report || "").replace(/\r/g, "").split("\n");
  const start = lines.findIndex((line) => {
    const match = line.match(/^\s*#{1,6}\s+(.+?)\s*#*\s*$/);
    return match && normalizeWeeklyResearchHeadingKey(match[1]) === key;
  });
  if (start < 0) return "";
  const endOffset = lines.slice(start + 1).findIndex((line) => /^\s*#{1,6}\s+/.test(line));
  const end = endOffset < 0 ? lines.length : start + 1 + endOffset;
  return lines.slice(start + 1, end).join("\n").trim();
}

function normalizeReportVariantForResearch(value = {}) {
  const raw = typeof value === "string" ? value : (value.variant || value.reportVariant || value.region || "");
  return normalizeReportVariant(raw);
}

function extractWeeklyResearchHeadingKeys(report = "") {
  return new Set(String(report || "").split("\n").flatMap((line) => {
    const match = line.match(/^\s*#{1,6}\s+(.+?)\s*#*\s*$/);
    return match ? [normalizeWeeklyResearchHeadingKey(match[1])] : [];
  }));
}

function normalizeWeeklyResearchHeadingKey(value = "") {
  return String(value || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

function findMissingResearchCitations(report = "") {
  const definitions = new Set();
  const citations = new Set();
  for (const line of String(report || "").split("\n")) {
    const definition = line.match(/^\s*-\s*\[(\d+)\]\s+\[[^\]]+\]\((?:https?:\/\/|wiki:\/\/)[^\s)]+\)\s*$/i);
    if (definition) {
      definitions.add(definition[1]);
      continue;
    }
    for (const match of line.matchAll(/\[(\d+)\]/g)) citations.add(match[1]);
  }
  return [...citations]
    .filter((number) => !definitions.has(number))
    .sort((left, right) => Number(left) - Number(right));
}

module.exports = {
  findMissingResearchCitations,
  getRequiredWeeklyResearchHeadings,
  inspectWeeklyResearchReport,
  inspectWeeklyResearchStructureWarnings,
  normalizeWeeklyResearchReportHeadings
};
