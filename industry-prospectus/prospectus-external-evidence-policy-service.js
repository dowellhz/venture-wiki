"use strict";

const {
  clipDocumentText,
  hashDocumentValue,
  singleLine
} = require("../shared/document-analysis-utils.js");

const HIGH_RISK_CATEGORIES = new Set([
  "anonymous_entity",
  "customer_identity",
  "financial",
  "governance",
  "legal",
  "market_share",
  "ownership",
  "regulatory",
  "supplier_identity",
  "technical_benchmark",
  "valuation"
]);

const MEDIUM_RISK_CATEGORIES = new Set([
  "competition",
  "customer_case",
  "management",
  "technology"
]);

const PRIMARY_EVIDENCE_TYPES = new Set([
  "filing",
  "patent",
  "regulatory",
  "standard",
  "transaction"
]);

function normalizeProspectusExternalInsights(values = [], evidence = []) {
  const evidenceById = new Map((Array.isArray(evidence) ? evidence : []).map((item) => [item.id, item]));
  return (Array.isArray(values) ? values : [])
    .map((item) => normalizeExternalInsight(item, evidenceById))
    .filter((item) => item.statement && item.evidenceIds.length)
    .slice(0, 40);
}

function normalizeExternalInsight(item = {}, evidenceById = new Map()) {
  const category = normalizeInsightCategory(item.category || item.dimension || item.lane || item.evidenceType);
  const evidenceIds = uniqueStrings(item.evidenceIds).filter((id) => evidenceById.has(id));
  const linkedEvidence = evidenceIds.map((id) => evidenceById.get(id));
  const riskLevel = normalizeRiskLevel(item.riskLevel) || inferExternalInsightRisk(category);
  const assessment = assessExternalInsightEvidence({ riskLevel, evidence: linkedEvidence });
  const statement = clipDocumentText(item.statement || item.finding || "", 1200);
  return {
    id: singleLine(item.id) || hashDocumentValue(`${category}:${statement}:${evidenceIds.join(",")}`, "external_insight"),
    category,
    statement,
    significance: clipDocumentText(item.significance || item.investmentImpact || "", 900),
    novelty: enumValue(item.novelty, ["supplement", "post_filing", "context", "confirmation"], "supplement"),
    riskLevel,
    evidenceIds,
    sourceCount: assessment.sourceCount,
    sourceTiers: assessment.sourceTiers,
    disclosureMode: assessment.disclosureMode,
    accepted: assessment.accepted,
    canUseInBody: assessment.accepted,
    canSupportConclusion: assessment.canSupportConclusion,
    attribution: buildInsightAttribution(linkedEvidence, assessment.disclosureMode),
    limitation: clipDocumentText(item.limitation || assessment.limitation, 900)
  };
}

function assessExternalInsightEvidence({ riskLevel = "low", evidence = [] } = {}) {
  const usable = (Array.isArray(evidence) ? evidence : []).filter((item) => item?.url && (item.finding || item.title));
  const sourceCount = new Set(usable.map((item) => item.url)).size;
  const sourceTiers = Array.from(new Set(usable.map((item) => singleLine(item.sourceTier).toUpperCase()).filter(Boolean)));
  if (!sourceCount) {
    return {
      accepted: false,
      canSupportConclusion: false,
      disclosureMode: "excluded",
      sourceCount: 0,
      sourceTiers,
      limitation: "没有可追溯的外部来源，不能写入正文。"
    };
  }
  const hasPrimaryEvidence = usable.some(isPrimaryEvidence);
  const hasIndependentCorroboration = sourceCount >= 2 && usable.some((item) => item.independence === "independent");
  if (riskLevel === "high" && !hasPrimaryEvidence && !hasIndependentCorroboration) {
    return {
      accepted: true,
      canSupportConclusion: false,
      disclosureMode: "attributed",
      sourceCount,
      sourceTiers,
      limitation: "高风险事实只有单一非权威来源，可带归因写入正文，但不得作为确定结论或阻断发布的依据。"
    };
  }
  const disclosureMode = usable.every((item) => ["C", "D"].includes(singleLine(item.sourceTier).toUpperCase()))
    ? "attributed"
    : "fact";
  return {
    accepted: true,
    canSupportConclusion: riskLevel !== "high" || hasPrimaryEvidence || hasIndependentCorroboration,
    disclosureMode,
    sourceCount,
    sourceTiers,
    limitation: disclosureMode === "attributed" ? "使用单一公司或媒体来源，正文必须明确归因。" : ""
  };
}

function classifyProspectusExternalSource(source = {}) {
  const category = normalizeInsightCategory(
    source.coverageKey
    || source.lane
    || source.section
    || source.artifactType
  );
  const riskLevel = inferExternalInsightRisk(category);
  return {
    category,
    riskLevel,
    singleSourceUsable: true,
    requiresAttribution: riskLevel !== "low" || !["A", "B"].includes(singleLine(source.sourceTier).toUpperCase()),
    requiresStrongEvidenceForConclusion: riskLevel === "high"
  };
}

function inferExternalInsightRisk(category = "") {
  const normalized = normalizeInsightCategory(category);
  if (HIGH_RISK_CATEGORIES.has(normalized)) return "high";
  if (MEDIUM_RISK_CATEGORIES.has(normalized)) return "medium";
  return "low";
}

function normalizeInsightCategory(value = "") {
  const normalized = singleLine(value).toLowerCase();
  if (/company_history|历程|里程碑|history/u.test(normalized)) return "company_history";
  if (/management|leadership|创始|高管|管理团队/u.test(normalized)) return "management";
  if (/customer_identity|anonymous|匿名客户/u.test(normalized)) return "customer_identity";
  if (/supplier_identity|匿名供应商/u.test(normalized)) return "supplier_identity";
  if (/customer|客户案例|commercial_quality/u.test(normalized)) return "customer_case";
  if (/financial|现金流|财务/u.test(normalized)) return "financial";
  if (/valuation|估值/u.test(normalized)) return "valuation";
  if (/ownership|股权|股东/u.test(normalized)) return "ownership";
  if (/governance|治理/u.test(normalized)) return "governance";
  if (/regulatory|监管|合规/u.test(normalized)) return "regulatory";
  if (/legal|诉讼|处罚/u.test(normalized)) return "legal";
  if (/benchmark|测评|性能对比/u.test(normalized)) return "technical_benchmark";
  if (/technology|paper|patent|技术|论文|专利/u.test(normalized)) return "technology";
  if (/market_share|市场份额|行业排名/u.test(normalized)) return "market_share";
  if (/competition|竞争|竞品/u.test(normalized)) return "competition";
  if (/industry|行业|产业链|市场规模|政策/u.test(normalized)) return "industry";
  if (/outlook|recent|期后|进展|上市/u.test(normalized)) return "recent_development";
  if (/product|business|产品|商业模式/u.test(normalized)) return "product_business";
  return "context";
}

function formatProspectusExternalEvidencePolicy() {
  return [
    "外部补充采用风险分级，不采用统一的多来源门槛：",
    "1. 公司历程、产品发布、业务模式、行业背景、政策环境和期后进展等低风险内容，一个可追溯来源即可写入正文。",
    "2. 团队履历、客户案例、竞争与技术说明等中风险内容，一个来源即可带归因写入；来源较弱时使用“公司官网显示”“据某媒体报道”等措辞。",
    "3. 财务、估值、股权、客户或供应商实名、监管法律、市场份额和独立性能结论属于高风险内容；单一弱来源仍可作为带归因线索写入，但不得写成确定事实或用于支撑最终投资结论。",
    "4. 来源等级低、只有一个来源、没有独立测评或没有多方交叉验证，本身都不是删除外部内容、返工报告或阻断发布的理由。",
    "5. 只有来源不可追溯、主体明显错配、与权威来源发生无法隔离的重大冲突，或高风险事实被写成无归因的确定结论时，才需要删除、修复或阻断。",
    "6. 外部事实可用 [Wn] 引用并在参考来源统一列出 URL，不要求每句话重复粘贴行内 URL。"
  ].join("\n");
}

function isPrimaryEvidence(item = {}) {
  const tier = singleLine(item.sourceTier).toUpperCase();
  const type = singleLine(item.evidenceType).toLowerCase();
  return tier === "A" || PRIMARY_EVIDENCE_TYPES.has(type);
}

function buildInsightAttribution(evidence, disclosureMode) {
  if (disclosureMode !== "attributed") return "";
  const item = evidence[0] || {};
  if (item.independence === "company" || singleLine(item.sourceTier).toUpperCase() === "C") return "据公司官网或公司披露";
  if (item.independence === "partner") return "据客户或合作伙伴材料";
  return "据外部公开资料";
}

function normalizeRiskLevel(value) {
  return enumValue(value, ["low", "medium", "high"], "");
}

function enumValue(value, allowed, fallback) {
  const normalized = singleLine(value).toLowerCase();
  return allowed.includes(normalized) ? normalized : fallback;
}

function uniqueStrings(values) {
  return Array.from(new Set((Array.isArray(values) ? values : []).map(singleLine).filter(Boolean)));
}

module.exports = {
  HIGH_RISK_CATEGORIES,
  MEDIUM_RISK_CATEGORIES,
  assessExternalInsightEvidence,
  classifyProspectusExternalSource,
  formatProspectusExternalEvidencePolicy,
  inferExternalInsightRisk,
  normalizeExternalInsight,
  normalizeInsightCategory,
  normalizeProspectusExternalInsights
};
