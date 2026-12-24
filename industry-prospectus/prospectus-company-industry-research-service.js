"use strict";

const { clipDocumentText, singleLine } = require("../shared/document-analysis-utils.js");

const INDUSTRY_DIMENSIONS = Object.freeze([
  "definition",
  "value_chain",
  "market_size",
  "growth_driver",
  "competition",
  "company_position",
  "risk"
]);

function normalizeCompanyTimeline(values = [], pages = [], evidenceIds = new Set()) {
  return (Array.isArray(values) ? values : []).map((item) => {
    const grounding = normalizePageGrounding(item, pages);
    const linkedEvidenceIds = stringList(item?.evidenceIds).filter((id) => evidenceIds.has(id));
    return {
      date: singleLine(item?.date).slice(0, 80),
      category: singleLine(item?.category || "公司发展").slice(0, 80),
      event: clipDocumentText(item?.event || "", 700),
      significance: clipDocumentText(item?.significance || "", 700),
      evidenceIds: linkedEvidenceIds,
      ...grounding,
      grounded: grounding.grounded || linkedEvidenceIds.length > 0
    };
  }).filter((item) => item.date && item.event && item.grounded).slice(0, 24);
}

function normalizeIndustryResearch(values = [], pages = [], evidenceIds = new Set()) {
  return (Array.isArray(values) ? values : []).map((item) => {
    const grounding = normalizePageGrounding(item, pages);
    const linkedEvidenceIds = stringList(item?.evidenceIds).filter((id) => evidenceIds.has(id));
    return {
      dimension: enumValue(item?.dimension, INDUSTRY_DIMENSIONS, "definition"),
      finding: clipDocumentText(item?.finding || "", 900),
      limitation: clipDocumentText(item?.limitation || "", 700),
      evidenceIds: linkedEvidenceIds,
      ...grounding,
      grounded: grounding.grounded || linkedEvidenceIds.length > 0
    };
  }).filter((item) => item.finding && item.grounded).slice(0, 28);
}

function buildCompanyTimelineMarkdown(values = []) {
  const rows = (Array.isArray(values) ? values : []).map((item) => [
    item.date,
    item.category,
    item.event,
    item.significance,
    [
      item.prospectusPage ? `Page ${item.prospectusPage}` : "",
      ...stringList(item.evidenceIds)
    ].filter(Boolean).join("、") || "待核验"
  ]);
  if (!rows.length) {
    rows.push(["待核验", "证据缺口", "未形成可核验的公司发展时间线", "不据此推断关键里程碑", "待补招股书或外部证据"]);
  }
  return markdownTable(["时间", "类别", "关键事件", "战略意义", "证据来源"], rows);
}

function buildIndustryResearchMarkdown(values = []) {
  const rows = (Array.isArray(values) ? values : []).map((item) => [
    industryDimensionLabel(item.dimension),
    item.finding,
    item.prospectusPage ? `Page ${item.prospectusPage}` : "外部资料",
    stringList(item.evidenceIds).join("、") || "无",
    item.limitation || "以已列证据边界为准"
  ]);
  if (!rows.length) {
    rows.push(["证据缺口", "未形成可核验的所在行业研究结论", "待补", "无", "不得以通用行业常识替代来源材料"]);
  }
  return markdownTable(["研究维度", "结论", "招股书证据", "外部证据编号", "限制"], rows);
}

function normalizePageGrounding(item = {}, pages = []) {
  const prospectusPage = positiveInteger(item?.prospectusPage);
  const evidenceQuote = singleLine(item?.evidenceQuote).slice(0, 900);
  const pageText = (pages || []).find((page) => Number(page?.page) === prospectusPage)?.text || "";
  const grounded = Boolean(prospectusPage && evidenceQuote && normalizeEvidenceText(pageText).includes(normalizeEvidenceText(evidenceQuote)));
  return { prospectusPage, evidenceQuote: grounded ? evidenceQuote : "", grounded };
}

function industryDimensionLabel(value) {
  return {
    definition: "行业定义",
    value_chain: "产业链",
    market_size: "市场规模与增速",
    growth_driver: "增长驱动",
    competition: "竞争格局",
    company_position: "公司行业位置",
    risk: "行业风险"
  }[value] || "行业研究";
}

function markdownTable(headers, rows) {
  const header = `| ${headers.map(escapeCell).join(" | ")} |`;
  const divider = `| ${headers.map(() => ":---").join(" | ")} |`;
  const body = rows.map((row) => `| ${headers.map((_, index) => escapeCell(row[index] || "待核验")).join(" | ")} |`);
  return [header, divider, ...body].join("\n");
}

function escapeCell(value) {
  return singleLine(value).replaceAll("|", "／") || "待核验";
}

function normalizeEvidenceText(value = "") {
  return String(value || "").normalize("NFKC").replace(/\s+/gu, "").toLowerCase();
}

function stringList(value) {
  return (Array.isArray(value) ? value : []).map(singleLine).filter(Boolean);
}

function enumValue(value, allowed, fallback) {
  const normalized = singleLine(value).toLowerCase();
  return allowed.includes(normalized) ? normalized : fallback;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : 0;
}

module.exports = {
  INDUSTRY_DIMENSIONS,
  normalizeCompanyTimeline,
  normalizeIndustryResearch,
  buildCompanyTimelineMarkdown,
  buildIndustryResearchMarkdown
};
