"use strict";

const { singleLine } = require("../shared/document-analysis-utils.js");
const {
  parseProspectusMarkdownDocument
} = require("./prospectus-markdown-document-service.js");

const HEADING = "外部搜索补充";
const CATEGORY_TARGETS = Object.freeze({
  company_history: "公司定位、发展历程与管理团队",
  management: "公司定位、发展历程与管理团队",
  product_business: "产品、业务模式与收入结构",
  customer_case: "客户、供应商与商业质量",
  industry: "行业格局、竞争地位与市场空间",
  competition: "行业格局、竞争地位与市场空间",
  market_share: "行业格局、竞争地位与市场空间",
  technology: "技术、知识产权与可复制壁垒",
  technical_benchmark: "技术、知识产权与可复制壁垒",
  financial: "财务表现与盈利质量",
  valuation: "股权结构、历史融资与上市前估值",
  ownership: "股权结构、历史融资与上市前估值",
  governance: "风险、关联交易与治理问题",
  regulatory: "风险、关联交易与治理问题",
  legal: "风险、关联交易与治理问题",
  recent_development: "未来展望、催化剂与待核验事项"
});

function assembleProspectusExternalInsights(markdown = "", researchDossier = {}) {
  const insights = (researchDossier.externalInsights || [])
    .filter((item) => item?.accepted && item?.canUseInBody && singleLine(item.statement));
  if (!insights.length) {
    return { report: String(markdown || "").trim(), changed: false, insertedInsightCount: 0 };
  }
  const document = parseProspectusMarkdownDocument(removeExistingSupplement(markdown));
  const evidenceById = new Map((researchDossier.evidence || []).map((item) => [singleLine(item.id), item]));
  const grouped = groupInsightsByTarget(insights);
  let insertedInsightCount = 0;
  const insertions = [];
  for (const [target, values] of grouped) {
    const parent = document.headings.find((item) => item.level === 1 && item.title === target);
    if (!parent) continue;
    const rows = values.map((item) => [
      categoryLabel(item.category),
      singleLine(item.statement),
      singleLine(item.attribution || "据外部公开资料"),
      formatInsightEvidence(item, evidenceById),
      singleLine(item.limitation || "按来源原意使用")
    ]);
    insertedInsightCount += rows.length;
    insertions.push({
      line: parent.endLine,
      block: [
        `## ${HEADING}`,
        "",
        "| 类别 | 外部新增内容 | 归因 | 证据 | 使用边界 |",
        "| :--- | :--- | :--- | :--- | :--- |",
        ...rows.map((row) => `| ${row.map(escapeCell).join(" | ")} |`)
      ]
    });
  }
  if (!insertions.length) {
    return { report: String(markdown || "").trim(), changed: false, insertedInsightCount: 0 };
  }
  for (const insertion of insertions.sort((left, right) => right.line - left.line)) {
    document.lines.splice(insertion.line, 0, "", ...insertion.block, "");
  }
  return {
    report: document.lines.join("\n").replace(/\n{3,}/gu, "\n\n").trim(),
    changed: true,
    insertedInsightCount
  };
}

function groupInsightsByTarget(insights = []) {
  const fallback = CATEGORY_TARGETS.recent_development;
  const groups = new Map();
  for (const insight of insights) {
    const target = CATEGORY_TARGETS[singleLine(insight.category).toLowerCase()] || fallback;
    const values = groups.get(target) || [];
    values.push(insight);
    groups.set(target, values);
  }
  return groups;
}

function formatInsightEvidence(item = {}, evidenceById = new Map()) {
  const values = (item.evidenceIds || []).map((id) => {
    const normalizedId = singleLine(id);
    return singleLine(evidenceById.get(normalizedId)?.citationId) || normalizedId;
  }).filter(Boolean);
  return Array.from(new Set(values)).join("、") || "待核验";
}

function removeExistingSupplement(markdown = "") {
  const document = parseProspectusMarkdownDocument(String(markdown || ""));
  const headings = document.headings.filter((item) => item.level >= 2 && item.title === HEADING);
  const lines = document.lines.slice();
  for (const heading of headings.sort((left, right) => right.startLine - left.startLine)) {
    lines.splice(heading.startLine, heading.endLine - heading.startLine);
  }
  return lines.join("\n").replace(/\n{3,}/gu, "\n\n").trim();
}

function categoryLabel(value = "") {
  return {
    company_history: "公司历程",
    management: "管理团队",
    product_business: "产品与业务",
    customer_case: "客户案例",
    industry: "行业研究",
    competition: "竞争格局",
    technology: "技术",
    recent_development: "期后进展",
    financial: "财务",
    valuation: "估值",
    ownership: "股权",
    governance: "治理",
    regulatory: "监管",
    legal: "法律",
    market_share: "市场份额",
    technical_benchmark: "技术测评"
  }[singleLine(value).toLowerCase()] || "外部背景";
}

function escapeCell(value = "") {
  return singleLine(value).replaceAll("|", "／") || "待核验";
}

module.exports = {
  assembleProspectusExternalInsights
};
