"use strict";

const { PROSPECTUS_ANALYSIS_SECTIONS } = require("../../industry-prospectus/prospectus-report-contract.js");

function buildValidProspectusReport() {
  const sections = PROSPECTUS_ANALYSIS_SECTIONS.map((section, index) => {
    const page = index + 1;
    const lead = section === "30秒结论"
      ? [
        "基本面判断：谨慎",
        "核心矛盾：收入快速增长，但经营现金流和客户集中度尚未证明增长质量。",
        "判断置信度：中",
        "估值前提：申请版本尚未披露发行价，估值判断待发行条款确认。",
        "三条核心逻辑：增长可见、现金流偏弱、技术壁垒仍需外部验证。",
        "三个关键红旗：客户集中、应收增长、关联交易。",
        "反向证据：若续约率和回款持续改善，当前谨慎判断可能偏保守。",
        "观点失效条件：经营现金流连续转正且客户集中度显著下降会推翻结论。"
      ].join("\n")
      : "";
    const dueDiligenceSubsection = ({
      "公司定位、发展历程与管理团队": ["## 公司发展历程"],
      "产品、业务模式与收入结构": ["## 产品与收入映射"],
      "技术、知识产权与可复制壁垒": ["## 技术证据矩阵"],
      "行业格局、竞争地位与市场空间": ["## 所在行业研究", "## 同行与替代方案矩阵"],
      "股权结构、历史融资与上市前估值": ["## Bear/Base/Bull 估值情景"],
      "未来展望、催化剂与待核验事项": ["## 证据缺口与待核验"]
    }[section] || []).join("\n\n结构化证据表。\n\n");
    const dueDiligenceBody = section === "股权结构、历史融资与上市前估值" ? [
      "系统情景假设（非事实）：以2025年收入3.46亿元（Page 9）为事实基数进行P/S敏感性分析。",
      "| 情景 | 收入基数 | 收入/增长假设 | P/S倍数 | 隐含股权价值 | 计算公式 | 触发条件 |",
      "|:---|:---|:---|:---|:---|:---|:---|",
      "| Bear | 3.46亿元 | 2025A收入不外推 | 1.5x | 5.19亿元 | 3.46亿元 × 1.5x = 5.19亿元 | 增长失速 |",
      "| Base | 3.46亿元 | 2025A收入不外推 | 3.0x | 10.38亿元 | 3.46亿元 × 3.0x = 10.38亿元 | 增长延续 |",
      "| Bull | 3.46亿元 | 2025A收入不外推 | 5.0x | 17.30亿元 | 3.46亿元 × 5.0x = 17.30亿元 | 技术与客户验证 |"
    ].join("\n") : "";
    return [
      `# ${section}`,
      lead,
      dueDiligenceSubsection,
      dueDiligenceBody,
      `招股书事实：Page ${page} 披露了该栏目的经营、财务或治理信息。`,
      `外部资料：https://example.com/evidence-${page} 于 2026-07-20 提供独立核验。`,
      "系统判断：当前证据更支持谨慎一侧，不能把发行人口径直接视为已经证实的竞争优势。",
      "分析补充。".repeat(36)
    ].filter(Boolean).join("\n\n");
  });
  return [...sections, "# 参考来源", "1. 独立核验资料 - https://example.com/evidence"].join("\n\n");
}

function buildParsedProspectus() {
  const pages = Array.from({ length: 12 }, (_, index) => ({
    page: index + 1,
    text: `第${index + 1}页招股书事实，包含业务、客户、财务、股权和风险信息。`.repeat(60),
    synthetic: false
  }));
  return {
    ok: true,
    text: pages.map((page) => `## Page ${page.page}\n\n${page.text}`).join("\n\n"),
    textPreview: pages[0].text,
    pages,
    pageCount: pages.length,
    engine: "docling",
    extractionQuality: { ok: true, pageCoverage: 1, cjkRatio: 0.8 },
    metadata: {
      companyName: "基流科技",
      market: "HK",
      documentVersion: "申请版本",
      filingDate: "2026-04-29",
      analysisAsOf: "2026-07-21",
      filename: "sehk26042906016_c.pdf",
      pageCount: pages.length,
      extractionEngine: "docling"
    }
  };
}

function buildValidResearchDossier() {
  return {
    version: 1,
    sectorAssessment: { key: "ai_infrastructure", label: "AI 基础设施", rationale: "核心收入来自算力集群产品", confidence: "high" },
    companyTimeline: [{ date: "2025-01", category: "产品", event: "发布核心产品", significance: "形成商业化基础", prospectusPage: 2, evidenceQuote: "发布核心产品", grounded: true }],
    industryResearch: [{ dimension: "competition", finding: "行业竞争包含平台厂商与客户自建", limitation: "市场份额尚待独立核验", prospectusPage: 5, evidenceQuote: "行业竞争", evidenceIds: [], grounded: true }],
    claims: [
      { id: "claim_product", category: "product", statement: "产品性能形成商业价值", status: "partially_verified", confidence: "medium", prospectusPages: [3], evidenceIds: ["evidence_paper"], counterEvidenceIds: [] },
      { id: "claim_financial", category: "financial", statement: "增长能够转化为现金流", status: "company_claim_only", confidence: "low", prospectusPages: [7], evidenceIds: [], counterEvidenceIds: [] },
      { id: "claim_valuation", category: "valuation", statement: "上市前估值有业绩支撑", status: "partially_verified", confidence: "medium", prospectusPages: [9], evidenceIds: [], counterEvidenceIds: [] }
    ],
    evidence: [{ id: "evidence_paper", claimIds: ["claim_product"], relation: "support", evidenceType: "paper", sourceTier: "A", independence: "independent", title: "技术论文", url: "https://dl.acm.org/example", finding: "证明底层方法", limitation: "不等同商业产品测评" }],
    technicalArtifacts: [{ id: "artifact_paper", artifactType: "paper", title: "技术论文", relevance: "team_capability", reproducibility: "medium" }],
    productMap: [{ product: "核心产品", components: ["调度", "网络"], proprietaryBoundary: "部分开源", revenueLink: "项目收入", customerProof: "招股书案例", unresolved: "软件收入待拆分" }],
    peerMatrix: [{ name: "客户自建", relationship: "customer_build", productScope: "内部集群", technicalComparison: "待核验", commercialComparison: "无需采购外部平台", valuationSnapshot: "不适用", evidenceIds: [] }],
    valuationScenarios: [
      { scenario: "bear", metric: "PS", assumptions: ["2025A收入3.46亿元（Page 9）", "系统敏感性假设"], multiple: "1.5x", impliedValue: "5.19亿元股权价值", triggers: ["增长失速"], invalidators: [] },
      { scenario: "base", metric: "PS", assumptions: ["2025A收入3.46亿元（Page 9）", "系统敏感性假设"], multiple: "3.0x", impliedValue: "10.38亿元股权价值", triggers: ["增长延续"], invalidators: [] },
      { scenario: "bull", metric: "PS", assumptions: ["2025A收入3.46亿元（Page 9）", "系统敏感性假设"], multiple: "5.0x", impliedValue: "17.30亿元股权价值", triggers: ["技术与客户验证"], invalidators: [] }
    ],
    unresolvedQuestions: [{ question: "是否存在独立公开测评", investmentImpact: "影响壁垒判断", requiredEvidence: "第三方生产测评", searchCoverage: "已查论文与产品测评" }],
    coverage: { searchedLanes: ["technology"], tierABSourceCount: 1, independentBenchmarkCount: 0, artifactCount: 1, claimCoverageRatio: 0.667, limitations: [] }
  };
}

module.exports = { buildParsedProspectus, buildValidProspectusReport, buildValidResearchDossier };
