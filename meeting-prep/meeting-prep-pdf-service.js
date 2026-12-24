"use strict";

const { renderMarkdownPdf } = require("../report/markdown-pdf-renderer.js");
const { meetingPurposeLabel } = require("./meeting-prep-contract.js");
const { normalizeKeyJudgments } = require("./meeting-prep-key-judgment-normalizer.js");

function createMeetingPrepPdfService({
  pdfRenderer = renderMarkdownPdf,
  now = () => new Date().toISOString()
} = {}) {
  async function renderBriefPdf(brief = {}) {
    const subjectName = displaySubjectName(brief);
    if (!subjectName) return { ok: false, error: "会前报告缺少研究对象" };
    try {
      const title = `${subjectName}会前研究报告`;
      const markdown = buildMeetingPrepMarkdown(brief, now());
      const buffer = await pdfRenderer({
        document: {
          title,
          subject: title,
          generatedAt: brief.generatedAt || now()
        },
        markdown,
        profile: "meetingPrep"
      });
      if (!buffer?.length || buffer.subarray(0, 4).toString() !== "%PDF") {
        return { ok: false, error: "会前研究 PDF 生成结果无效" };
      }
      return {
        ok: true,
        buffer,
        filename: `${safeFilename(subjectName)}-会前研究-v${brief.version || 1}.pdf`
      };
    } catch (error) {
      return { ok: false, error: error.message || String(error) };
    }
  }

  return { renderBriefPdf };
}

function buildMeetingPrepMarkdown(brief = {}, generatedAt = "") {
  const sections = brief.sections || {};
  const researchReport = normalizeEmbeddedResearchReport(brief.researchReportMarkdown);
  const frontMatter = [
    `# ${displaySubjectName(brief) || "研究对象"}会前研究报告`,
    "",
    `研究目的：${meetingPurposeLabel(brief.purpose)}`,
    `报告版本：v${brief.version || 1}`,
    `生成时间：${formatDateTime(brief.generatedAt || generatedAt)}`,
    "",
    "---",
    "",
    "## 一页决策摘要",
    ...executiveSummaryLines(sections.executiveSummary),
    "",
    "## 关键判断与未知项",
    ...judgmentLines(sections.keyJudgments)
  ];
  if (researchReport) {
    return [
      ...frontMatter,
      ...supplementalMaterialAnalysisLines(sections.materialAnalysis),
      "",
      "<!-- pagebreak -->",
      "",
      "# 行业研究正文",
      "",
      "> 以下正文保留深度研究的完整结果；用户陈述、推断和未交叉验证信息仍需在会中核实。",
      "",
      researchReport
    ].join("\n");
  }
  const questions = sections.questions || {};
  return [
    ...frontMatter,
    "",
    "<!-- pagebreak -->",
    "",
    "# 会前研究正文",
    "",
    ...supplementalMaterialAnalysisLines(sections.materialAnalysis),
    "",
    ...buildLegacyResearchSections(sections),
    "",
    "## 会面问题与尽调清单",
    "### 必须问",
    ...questionLines(questions.mustAsk),
    "### 深入问",
    ...questionLines(questions.explore),
    "### 可选问",
    ...questionLines(questions.optional),
    "",
    "## 资料缺口与核验事项",
    ...gapLines(brief.gaps),
    "",
    "## 已抓取并纳入证据集的来源",
    "",
    "> 本节仅列出系统已抓取的结构化来源；研究正文中 ODR 新发现的链接仍需二次核验。",
    ...sourceLines(sections.sources)
  ].join("\n");
}

function supplementalMaterialAnalysisLines(value) {
  const documents = supplementalMaterialDocuments(value);
  if (!documents.length) return [];
  return [
    "",
    "## 用户材料要点",
    "",
    "> 用户材料仅作为研究线索；公开核验结果以研究正文为准。",
    "",
    ...documents.flatMap((document, index) => supplementalMaterialDocumentLines(document, index))
  ];
}

function supplementalMaterialDocuments(value) {
  if (!value) return [];
  const documents = Array.isArray(value)
    ? value
    : Array.isArray(value.documents)
      ? value.documents
      : [value];
  return documents.filter((document) => document && typeof document === "object");
}

function supplementalMaterialDocumentLines(document, index) {
  const filename = compactMaterialText(document.filename) || `补充材料 ${index + 1}`;
  const summary = compactMaterialText(document.summary);
  const keyClaims = materialItems(document.keyClaims);
  const claims = (keyClaims.length ? keyClaims : materialMetricItems(document.keyMetrics)).slice(0, 4);
  const verificationItems = materialItems(document.verificationItems).slice(0, 3);
  return [
    `### 《${filename}》`,
    summary ? `材料概述：${summary}` : "",
    claims.length ? "**关键线索**" : "",
    ...claims.map((item) => `- ${materialClaimText(item)}`),
    verificationItems.length ? "**优先核实**" : "",
    ...verificationItems.map((item) => `- ${materialClaimText(item)}`),
    ""
  ].filter((line, lineIndex, lines) => line || lineIndex === lines.length - 1);
}

function materialItems(value) {
  return Array.isArray(value) ? value.filter(Boolean) : value ? [value] : [];
}

function materialMetricItems(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return materialItems(value);
  return Object.entries(value).map(([domain, text]) => ({ domain, text }));
}

function materialClaimText(value) {
  if (isScalar(value)) return compactMaterialText(value);
  const text = compactMaterialText(value?.text || value?.claim || value?.summary);
  const domain = compactMaterialText(value?.domain);
  return domain && text ? `${domain}：${text}` : text || domain || "待核实";
}

function compactMaterialText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function buildLegacyResearchSections(sections = {}) {
  return [
    "## 公司情况",
    ...markdownValue(sections.company),
    "",
    "## 创始人与核心团队",
    ...markdownValue(sections.leadership),
    "",
    "## 行业与竞争格局",
    ...markdownValue(sections.industry),
    "",
    "## 论文与技术研究",
    ...markdownValue(sections.papers),
    "",
    "## 近期动态",
    ...markdownValue(sections.recentDevelopments)
  ];
}

function normalizeEmbeddedResearchReport(value) {
  const lines = String(value || "").trim().split(/\r?\n/);
  const firstContent = lines.findIndex((line) => line.trim());
  if (firstContent >= 0 && isEmbeddedReportTitle(lines[firstContent])) {
    lines.splice(firstContent, 1);
    while (lines[firstContent] !== undefined && (
      !lines[firstContent].trim()
      || /^---+$/.test(lines[firstContent].trim())
      || /^\*\*(?:报告日期|研究类型|会面目的)[：:]/.test(lines[firstContent].trim())
    )) {
      lines.splice(firstContent, 1);
    }
  }
  return lines.join("\n").trim().replace(/^(#{1,5})(\s+)/gm, "$1#$2");
}

function isEmbeddedReportTitle(value) {
  const heading = String(value || "").trim().match(/^#\s+(.+)$/);
  return Boolean(heading && /(?:会前|尽调|行业研究|研究)报告/.test(heading[1]));
}

function executiveSummaryLines(value) {
  const items = summaryItems(value);
  if (!items.length) return ["暂无可靠摘要，建议直接阅读研究正文。"];
  return items.map((item) => `- ${item.replace(/^[-*+•]\s+/, "")}`);
}

function summaryItems(value) {
  if (value === null || value === undefined || value === "") return [];
  if (isScalar(value)) {
    return String(value).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  }
  if (Array.isArray(value)) return value.flatMap(summaryItems);
  const preferred = ["text", "summary", "conclusion", "overview", "keyTakeaway"]
    .flatMap((key) => summaryItems(value[key]));
  if (preferred.length) return [...new Set(preferred)];
  return Object.values(value).flatMap(summaryItems);
}

function displaySubjectName(brief = {}) {
  return String(brief.companyName || brief.subjectName || "").trim();
}

function markdownValue(value, depth = 0) {
  if (value === null || value === undefined || value === "") return ["暂无可靠资料，建议会中核实。"];
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value).split(/\r?\n/).filter(Boolean);
  }
  if (Array.isArray(value)) {
    if (!value.length) return ["暂无可靠资料，建议会中核实。"];
    return value.flatMap((item) => {
      if (isScalar(item)) return [`- ${String(item)}`];
      return markdownValue(item, depth + 1).map((line) => line.startsWith("- ") ? line : `- ${line}`);
    });
  }
  const rows = Object.entries(value).flatMap(([key, item]) => {
    if (isScalar(item)) return [`- ${labelFor(key)}：${String(item || "待核实")}`];
    const nested = markdownValue(item, depth + 1);
    return [`### ${labelFor(key)}`, ...nested];
  });
  return rows.length ? rows : ["暂无可靠资料，建议会中核实。"];
}

function questionLines(value) {
  return Array.isArray(value) && value.length
    ? value.map((item) => `- ${String(item)}`)
    : ["- 暂无"];
}

function sourceLines(value) {
  if (!Array.isArray(value) || !value.length) return ["暂无可展示来源。"];
  return value.map((source, index) => {
    const title = source.title || source.publisher || `来源 ${index + 1}`;
    return `${index + 1}. ${title}${source.url ? ` - ${source.url}` : ""}`;
  });
}

function gapLines(value) {
  if (!Array.isArray(value) || !value.length) return ["暂无额外资料缺口。"];
  return value.map((gap) => {
    if (isScalar(gap)) return `- ${String(gap)}`;
    const domain = labelFor(gap?.domain || "unknown");
    const severity = labelFor(gap?.severity || "info");
    return `- ${domain}（${severity}）：${gapReasonLabel(gap?.reason)}`;
  });
}

function gapReasonLabel(value) {
  const reason = String(value || "").trim();
  const labels = {
    "company knowledge is stale or has no freshness timestamp": "公司知识可能陈旧或缺少更新时间",
    "leadership knowledge is missing": "缺少创始人与核心团队资料",
    "industry knowledge is missing": "缺少行业与市场资料",
    "papers knowledge is missing": "缺少论文与研究成果资料",
    "recentDevelopments knowledge is missing": "缺少近期动态资料"
  };
  return labels[reason] || reason || "待核实";
}

function judgmentLines(value) {
  const items = normalizeKeyJudgments(value).items;
  if (!items.length) return ["暂无结构化关键判断，请以完整行业研究正文为准。"];
  return items.map((item) => `- ${judgmentItemText(item)}`).filter((line) => line !== "- ");
}

function judgmentItemText(item) {
  if (isScalar(item)) return String(item || "");
  const conclusion = item?.text || "";
  const detail = [
    item?.domain ? `领域：${labelFor(item.domain)}` : "",
    Number.isFinite(Number(item?.confidence)) ? `置信度：${Math.round(Number(item.confidence) * 100)}%` : "",
    item?.confidenceLevel ? `置信度：${confidenceLevelLabel(item.confidenceLevel)}` : "",
    item?.inference === true ? "性质：推断" : ""
  ].filter(Boolean).join("；");
  return conclusion ? `${conclusion}${detail ? `（${detail}）` : ""}` : "";
}

function confidenceLevelLabel(value) {
  return ({ high: "高", medium: "中", low: "低" })[value] || "待核实";
}

function isScalar(value) {
  return value === null || ["string", "number", "boolean"].includes(typeof value);
}

function labelFor(value) {
  const labels = {
    summary: "摘要",
    businessModel: "商业模式",
    name: "姓名",
    role: "身份",
    conclusion: "结论",
    evidence: "证据",
    risks: "风险",
    opportunities: "机会",
    unknowns: "待核实",
    sourceIds: "来源",
    items: "判断",
    domain: "领域",
    severity: "级别",
    reason: "原因",
    company: "公司信息",
    leadership: "创始人与团队",
    industry: "行业与市场",
    papers: "论文与研究",
    recentDevelopments: "近期动态",
    materialAnalysis: "用户补充材料分析",
    documents: "材料",
    filename: "文件名",
    keyClaims: "关键陈述",
    keyMetrics: "关键指标",
    assumptions: "关键假设",
    verificationItems: "陈述核验",
    questions: "建议追问",
    resourceDiscovery: "公开资源发现",
    deepResearch: "深度研究",
    technology: "技术",
    business: "商业",
    investment: "投资",
    warn: "需关注",
    fatal: "严重",
    info: "提示",
    unknown: "未分类"
  };
  return labels[value] || value;
}

function formatDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString().replace("T", " ").slice(0, 19);
}

function safeFilename(value) {
  return String(value || "公司").replace(/[\\/:*?"<>|]/g, "_").slice(0, 80);
}

module.exports = {
  createMeetingPrepPdfService,
  buildMeetingPrepMarkdown,
  normalizeEmbeddedResearchReport
};
