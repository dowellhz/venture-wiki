"use strict";

const { singleLine } = require("../shared/document-analysis-utils.js");

const PROSPECTUS_RESEARCH_COVERAGE = Object.freeze([
  coverage("company_history", "business", "公司发展历程", "official_profile", "entity", "发展历程 成立 里程碑 产品 商业化"),
  coverage("management_team", "business", "管理团队", "leadership_profile", "entity", "创始人 董事 高管 履历 任职"),
  coverage("product_business", "product", "产品与商业模式", "customer_case", "entity", "核心产品 商业模式 收入 客户 部署 案例"),
  coverage("commercial_quality", "customer", "客户供应商与商业质量", "customer_case", "entity", "客户 供应商 续约 交付 回款 商业化"),
  coverage("industry_market", "industry", "所在行业研究", "industry_research", "industry", "所在行业 产业链 市场规模 增速 政策 驱动"),
  coverage("competition", "competition", "竞争格局", "industry_research", "industry", "竞争对手 市场份额 替代方案 客户自建"),
  coverage("technology_paper", "technology", "技术论文", "paper", "entity", "创始人 团队 论文 DOI 会议 技术"),
  coverage("technology_benchmark", "technology", "独立测评", "benchmark", "entity", "产品 benchmark 测评 独立 性能 SLA"),
  coverage("technology_ip", "technology", "知识产权与开源", "patent", "entity", "专利 开源 GitHub 标准 认证"),
  coverage("financial_cash", "financial", "财务与现金流", "filing", "entity", "财务 收入 毛利 现金流 应收 存货 债务"),
  coverage("ownership_valuation", "valuation", "股权融资与估值", "transaction", "entity", "融资 股东 投后估值 老股 转让"),
  coverage("ipo_structure", "ipo", "IPO安排与募资用途", "filing", "entity", "IPO 募资用途 上市架构 发行条款"),
  coverage("risk_governance", "governance", "风险与治理", "regulatory", "entity", "诉讼 处罚 关联交易 合规 治理"),
  coverage("outlook_updates", "outlook", "期后进展与展望", "recent_development", "entity", "最新进展 新产品 新客户 合作 订单 扩产")
]);

function ensureProspectusResearchCoverage(queries = [], company = "目标公司", claims = [], maxQueries = 14) {
  const normalized = (Array.isArray(queries) ? queries : []).map((item) => ({
    ...item,
    coverageKey: resolveCoverageKey(item)
  }));
  const selected = [];
  for (const definition of PROSPECTUS_RESEARCH_COVERAGE) {
    const requested = normalized.find((item) => item.coverageKey === definition.key);
    const baseline = buildCoverageQuery(definition, company, claims);
    selected.push(requested ? {
      ...baseline,
      ...requested,
      coverageKey: definition.key,
      sourceScope: definition.sourceScope
    } : baseline);
  }
  return selected.slice(0, maxQueries);
}

function buildProspectusCoverageQueries(company = "目标公司", claims = []) {
  return PROSPECTUS_RESEARCH_COVERAGE.map((definition) => buildCoverageQuery(definition, company, claims));
}

function resolveCoverageKey(item = {}) {
  const explicit = singleLine(item.coverageKey).toLowerCase();
  if (PROSPECTUS_RESEARCH_COVERAGE.some((definition) => definition.key === explicit)) return explicit;
  const lane = singleLine(item.lane).toLowerCase();
  const artifactType = singleLine(item.artifactType).toLowerCase();
  const exactLane = PROSPECTUS_RESEARCH_COVERAGE.find((definition) => (
    definition.lane === lane && definition.artifactType === artifactType
  ))?.key;
  if (exactLane) return exactLane;
  const routeText = `${lane} ${singleLine(item.section).toLowerCase()} ${artifactType}`;
  return COVERAGE_ROUTE_PATTERNS.find((route) => route.pattern.test(routeText))?.key || "";
}

function buildCoverageQuery(definition, company, claims) {
  return {
    id: `baseline_${definition.key}`,
    coverageKey: definition.key,
    lane: definition.lane,
    section: definition.section,
    artifactType: definition.artifactType,
    sourceScope: definition.sourceScope,
    claimIds: (claims || [])
      .filter((claim) => definition.claimCategories.includes(claim.category))
      .map((claim) => claim.id),
    query: `${company} ${definition.queryTerms}`,
    rationale: `补齐报告栏目：${definition.section}`,
    priority: definition.priority
  };
}

function coverage(key, lane, section, artifactType, sourceScope, queryTerms) {
  return Object.freeze({
    key,
    lane,
    section,
    artifactType,
    sourceScope,
    queryTerms,
    claimCategories: claimCategoriesForLane(lane),
    priority: ["financial", "valuation", "governance"].includes(lane) ? "high" : "medium"
  });
}

function claimCategoriesForLane(lane) {
  return {
    business: ["product", "business"],
    customer: ["customer", "customers", "supplier"],
    industry: ["competition", "industry"],
    competition: ["competition", "industry"],
    technology: ["technology", "product"],
    financial: ["financial", "finance", "cash_flow", "debt"],
    valuation: ["valuation", "financial"],
    ipo: ["ipo", "governance"],
    governance: ["governance", "risk"]
  }[lane] || [lane];
}

const COVERAGE_ROUTE_PATTERNS = Object.freeze([
  { key: "company_history", pattern: /历程|歷程|里程碑|history/u },
  { key: "management_team", pattern: /管理|高管|创始|創始|team|leadership/u },
  { key: "product_business", pattern: /产品|產品|业务模式|業務模式|product/u },
  { key: "commercial_quality", pattern: /客户|客戶|供应商|供應商|商业质量|商業質量/u },
  { key: "industry_market", pattern: /行业|行業|市场空间|市場空間|industry/u },
  { key: "competition", pattern: /竞争|競爭|竞品|競品|competition/u },
  { key: "technology_paper", pattern: /论文|論文|paper/u },
  { key: "technology_benchmark", pattern: /测评|測評|benchmark/u },
  { key: "technology_ip", pattern: /专利|專利|知识产权|知識產權|patent/u },
  { key: "financial_cash", pattern: /财务|財務|现金流|現金流|financial/u },
  { key: "ownership_valuation", pattern: /估值|融资|融資|股权|股權|valuation/u },
  { key: "ipo_structure", pattern: /ipo|上市架构|上市架構|募资|募資/u },
  { key: "risk_governance", pattern: /风险|風險|治理|诉讼|訴訟|合规|合規|监管|監管/u },
  { key: "outlook_updates", pattern: /期后|期後|展望|最新进展|最新進展|outlook/u }
]);

module.exports = {
  PROSPECTUS_RESEARCH_COVERAGE,
  buildProspectusCoverageQueries,
  ensureProspectusResearchCoverage,
  resolveCoverageKey
};
