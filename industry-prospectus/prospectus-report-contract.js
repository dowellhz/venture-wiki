"use strict";

const PROSPECTUS_REPORT_SECTIONS = Object.freeze([
  section("conclusion", "30秒结论"),
  section("company_team", "公司定位、发展历程与管理团队"),
  section("product_business", "产品、业务模式与收入结构"),
  section("commercial_quality", "客户、供应商与商业质量"),
  section("market_competition", "行业格局、竞争地位与市场空间"),
  section("technology_moat", "技术、知识产权与可复制壁垒"),
  section("financial_quality", "财务表现与盈利质量"),
  section("cash_capital", "现金流、营运资本与债务"),
  section("ownership_valuation", "股权结构、历史融资与上市前估值"),
  section("ipo_structure", "IPO安排、募资用途与上市架构"),
  section("risk_governance", "风险、关联交易与治理问题"),
  section("outlook_gaps", "未来展望、催化剂与待核验事项")
]);

const PROSPECTUS_STRUCTURED_BLOCKS = Object.freeze([
  block("company_timeline", "公司发展历程", "company_team", "companyTimeline", {
    aliases: ["发展历程", "公司历程", "公司发展时间线"]
  }),
  block("product_revenue_map", "产品与收入映射", "product_business", "productMap", {
    allowSuffix: true
  }),
  block("industry_research", "所在行业研究", "market_competition", "industryResearch", {
    aliases: ["行业研究", "所在行业深度研究"]
  }),
  block("technology_evidence", "技术证据矩阵", "technology_moat", "technicalArtifacts"),
  block("peer_matrix", "同行与替代方案矩阵", "market_competition", "peerMatrix", {
    aliases: ["同行及替代方案矩阵", "同行与替代技术矩阵"]
  }),
  block("valuation_scenarios", "Bear/Base/Bull 估值情景", "ownership_valuation", "valuationScenarios", {
    aliases: ["Bear / Base / Bull 估值情景"]
  }),
  block("evidence_gaps", "证据缺口与待核验", "outlook_gaps", "unresolvedQuestions", {
    aliases: ["待核验事项（证据缺口）", "待核验事项(证据缺口)", "证据缺口及待核验事项"]
  })
]);

const PROSPECTUS_ANALYSIS_SECTIONS = Object.freeze(PROSPECTUS_REPORT_SECTIONS.map((item) => item.title));
const REQUIRED_DUE_DILIGENCE_SUBSECTIONS = Object.freeze(PROSPECTUS_STRUCTURED_BLOCKS.map((item) => item.title));

function findProspectusSectionByKey(key) {
  return PROSPECTUS_REPORT_SECTIONS.find((item) => item.key === key) || null;
}

function matchProspectusSection(title) {
  return matchDefinition(title, PROSPECTUS_REPORT_SECTIONS);
}

function matchProspectusStructuredBlock(title) {
  return matchDefinition(title, PROSPECTUS_STRUCTURED_BLOCKS);
}

function matchDefinition(title, definitions) {
  const candidate = normalizeContractHeading(title);
  if (!candidate) return null;
  for (const definition of definitions) {
    const names = [definition.title, ...(definition.aliases || [])];
    if (names.some((name) => normalizeContractHeading(name) === candidate)) return definition;
    const canonical = normalizeContractHeading(definition.title);
    if (definition.allowSuffix && hasAllowedHeadingSuffix(candidate, canonical)) return definition;
  }
  return null;
}

function normalizeContractHeading(value = "") {
  return Array.from(String(value || "").normalize("NFKC").trim().toLowerCase())
    .filter((character) => character.trim() !== "")
    .map((character) => character === "／" ? "/" : character)
    .join("");
}

function hasAllowedHeadingSuffix(candidate, canonical) {
  if (!candidate.startsWith(canonical) || candidate.length === canonical.length) return false;
  return new Set(["(", "（", ":", "：", "-", "—"]).has(candidate.slice(canonical.length, canonical.length + 1));
}

function section(key, title, options = {}) {
  return Object.freeze({ key, title, level: 1, aliases: options.aliases || [], allowSuffix: Boolean(options.allowSuffix) });
}

function block(key, title, parentKey, sourceField, options = {}) {
  return Object.freeze({
    key,
    title,
    parentKey,
    sourceField,
    level: 2,
    aliases: options.aliases || [],
    allowSuffix: Boolean(options.allowSuffix)
  });
}

module.exports = {
  PROSPECTUS_ANALYSIS_SECTIONS,
  PROSPECTUS_REPORT_SECTIONS,
  PROSPECTUS_STRUCTURED_BLOCKS,
  REQUIRED_DUE_DILIGENCE_SUBSECTIONS,
  findProspectusSectionByKey,
  matchProspectusSection,
  matchProspectusStructuredBlock,
  normalizeContractHeading
};
