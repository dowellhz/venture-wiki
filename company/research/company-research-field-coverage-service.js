"use strict";

const {
  COMPANY_DETAIL_CORE_SECTIONS
} = require("../../shared/company-detail-section-order.js");
const {
  STARTUP_RESEARCH_METHODOLOGY
} = require("../../shared-company/research/startup-research-methodology.js");

const FIELD_PRIORITIES = Object.freeze({
  公司简介: 100,
  核心业务: 98,
  公司定位: 94,
  产品与服务: 92,
  技术与产品壁垒: 91,
  CEO: 90,
  创始团队: 88,
  商业模式: 86,
  竞争格局与差异化: 85,
  本轮融资: 84,
  融资历史: 82,
  财务与经营数据: 78,
  经营进展: 74,
  风险与问题: 70,
  观点: 62,
  投资领域: 58
});

const QUERY_GROUPS = Object.freeze([
  queryGroup("profile", "概览与定位", ["公司简介", "公司定位", "投资领域"], 100, [
    "{name} 官网 公司介绍 主营业务"
  ]),
  queryGroup("business", "产品与业务", ["核心业务", "产品与服务", "商业模式"], 98, [
    "{name} 官网 产品 服务 商业模式"
  ]),
  queryGroup("moat_competition", "壁垒与竞争", ["技术与产品壁垒", "竞争格局与差异化"], 92, [
    "{name} 官网 核心产品 技术原理 专利 性能验证 认证 客户案例 量产 竞争对手 替代方案 产品对比 差异化"
  ], {
    methodology: STARTUP_RESEARCH_METHODOLOGY.id,
    evidenceRoles: STARTUP_RESEARCH_METHODOLOGY.evidenceRoles
  }),
  queryGroup("leadership", "团队", ["CEO", "创始团队"], 96, [
    "{name} CEO 创始人 管理团队"
  ]),
  queryGroup("current_financing", "本轮融资", ["本轮融资"], 90, [
    "{name} 最新融资 金额 投资方 资金用途"
  ]),
  queryGroup("financing_history", "融资历史", ["融资历史"], 88, [
    "{name} 融资历史 轮次 投资方 估值"
  ]),
  queryGroup("financials", "财务与经营", ["财务与经营数据", "经营进展"], 82, [
    "{name} 营收 收入 利润 客户 经营进展"
  ]),
  queryGroup("risk_opinion", "风险与观点", ["风险与问题", "观点"], 72, [
    "{name} 风险 挑战 竞争 行业分析"
  ])
]);

const COVERAGE_STATUSES = new Set(["missing", "weak", "sufficient", "conflicted"]);
const EVIDENCE_STATUS_MAP = Object.freeze({
  verified: "sufficient",
  single: "weak",
  pending: "weak",
  weak: "weak",
  conflict: "conflicted"
});

function createCompanyResearchFieldCoverageService({
  coreFields = COMPANY_DETAIL_CORE_SECTIONS,
  queryGroups = QUERY_GROUPS
} = {}) {
  const normalizedCoreFields = normalizeFields(coreFields);
  const coreFieldSet = new Set(normalizedCoreFields);

  function assessCoverage({
    material = {},
    existingEntry = null,
    semanticCoverage = []
  } = {}) {
    const entry = existingEntry || material.existingEntry || {};
    const evidenceByField = indexFieldEvidence([
      ...(Array.isArray(entry.fieldEvidence) ? entry.fieldEvidence : []),
      ...(Array.isArray(material.fieldEvidence) ? material.fieldEvidence : [])
    ]);
    const semanticByField = indexSemanticCoverage([
      ...(Array.isArray(material.researchCoverage) ? material.researchCoverage : []),
      ...(Array.isArray(material.researchPlan?.coverage) ? material.researchPlan.coverage : []),
      ...(Array.isArray(semanticCoverage) ? semanticCoverage : [])
    ], coreFieldSet);

    return normalizedCoreFields.map((field) => {
      const semantic = semanticByField.get(field);
      if (semantic) return normalizeCoverageItem(field, semantic);

      const evidence = evidenceByField.get(field);
      if (evidence) {
        const status = EVIDENCE_STATUS_MAP[String(evidence.status || "")] || "weak";
        const sourceCount = countEvidenceSources(evidence);
        return normalizeCoverageItem(field, {
          status,
          reason: evidenceReason(status, sourceCount),
          evidenceCount: sourceCount,
          sourceCount
        });
      }

      const value = readStructuredFieldValue(field, material, entry);
      return normalizeCoverageItem(field, value
        ? {
            status: "weak",
            reason: "已有结构化字段值，但缺少可核验字段证据",
            evidenceCount: 0,
            sourceCount: 0
          }
        : {
            status: "missing",
            reason: "当前没有结构化字段值或字段证据",
            evidenceCount: 0,
            sourceCount: 0
          });
    });
  }

  function buildGapQueries(companyName, coverage = [], { maxQueries = 8 } = {}) {
    const name = clean(companyName);
    if (!name) return [];
    const coverageByField = new Map(
      normalizeCoverage(coverage, coreFieldSet).map((item) => [item.field, item])
    );
    return queryGroups
      .map((group) => buildGroupQuery(name, group, coverageByField, coreFieldSet))
      .filter(Boolean)
      .sort((left, right) => right.priority - left.priority)
      .slice(0, Math.max(1, Number(maxQueries) || 1));
  }

  function mergeCoverage(baseCoverage = [], supplementalCoverage = []) {
    const base = indexSemanticCoverage(baseCoverage, coreFieldSet);
    const supplemental = indexSemanticCoverage(supplementalCoverage, coreFieldSet);
    return normalizedCoreFields.map((field) => (
      normalizeCoverageItem(field, supplemental.get(field) || base.get(field) || {
        status: "missing",
        reason: "当前没有结构化字段值或字段证据"
      })
    ));
  }

  function summarizeCoverage(coverage = []) {
    const items = normalizeCoverage(coverage, coreFieldSet);
    const counts = {
      total: normalizedCoreFields.length,
      sufficient: 0,
      weak: 0,
      missing: 0,
      conflicted: 0
    };
    for (const item of items) counts[item.status] += 1;
    return {
      ...counts,
      actionable: counts.weak + counts.missing + counts.conflicted,
      coverageRate: counts.total ? Number((counts.sufficient / counts.total).toFixed(4)) : 0
    };
  }

  function coverageGaps(coverage = []) {
    return normalizeCoverage(coverage, coreFieldSet)
      .filter((item) => item.status !== "sufficient")
      .map((item) => ({
        group: findQueryGroupForField(item.field, queryGroups)?.key || "other",
        field: item.field,
        section: item.field,
        status: item.status,
        reason: item.reason,
        severity: FIELD_PRIORITIES[item.field] >= 86 ? "warn" : "info"
      }));
  }

  return {
    assessCoverage,
    buildGapQueries,
    coverageGaps,
    mergeCoverage,
    summarizeCoverage
  };
}

function buildGroupQuery(companyName, group, coverageByField, coreFieldSet) {
  const intendedFields = group.fields
    .filter((field) => coreFieldSet.has(field))
    .filter((field) => coverageByField.get(field)?.status !== "sufficient");
  if (!intendedFields.length) return null;
  const priority = Math.max(
    group.priority,
    ...intendedFields.map((field) => FIELD_PRIORITIES[field] || 50)
  );
  return {
    id: `coverage:${group.key}`,
    queryId: `coverage:${group.key}`,
    key: group.key,
    group: group.key,
    researchGroup: group.key,
    section: group.label,
    intendedFields,
    priority,
    query: group.queryTemplates[0].replace("{name}", companyName).trim(),
    mode: intendedFields.some((field) => coverageByField.get(field)?.status === "conflicted")
      ? "conflict_resolution"
      : "evidence_gap",
    queryTerms: [
      {
        value: companyName,
        status: "company",
        kind: "canonical_name",
        sourceUrl: "",
        evidenceQuote: ""
      },
      ...group.queryTemplates[0]
        .replace("{name}", "")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((value) => ({
          value,
          status: "generic",
          kind: group.key,
          sourceUrl: "",
          evidenceQuote: ""
        }))
    ],
    source: "field_coverage",
    methodology: group.methodology || "",
    evidenceRoles: [...(group.evidenceRoles || [])]
  };
}

function queryGroup(key, label, fields, priority, queryTemplates, options = {}) {
  return Object.freeze({
    key,
    label,
    fields: Object.freeze(fields),
    priority,
    queryTemplates: Object.freeze(queryTemplates),
    methodology: options.methodology || "",
    evidenceRoles: Object.freeze([...(options.evidenceRoles || [])])
  });
}

function normalizeCoverage(values = [], coreFieldSet = new Set(COMPANY_DETAIL_CORE_SECTIONS)) {
  return Array.from(indexSemanticCoverage(values, coreFieldSet).values());
}

function indexSemanticCoverage(values = [], coreFieldSet) {
  const indexed = new Map();
  for (const item of Array.isArray(values) ? values : []) {
    const field = clean(item?.field || item?.fieldLabel || item?.section);
    if (!coreFieldSet.has(field)) continue;
    indexed.set(field, normalizeCoverageItem(field, item));
  }
  return indexed;
}

function indexFieldEvidence(values = []) {
  const indexed = new Map();
  for (const item of values) {
    const field = normalizeEvidenceField(item?.fieldLabel || item?.fieldKey);
    if (!field || !COMPANY_DETAIL_CORE_SECTIONS.includes(field)) continue;
    const previous = indexed.get(field);
    if (!previous || evidenceRank(item?.status) > evidenceRank(previous?.status)) {
      indexed.set(field, item);
    }
  }
  return indexed;
}

function normalizeEvidenceField(value) {
  const field = clean(value).replace(/^sections\./, "");
  if (field === "公司介绍") return "公司简介";
  return field;
}

function normalizeCoverageItem(field, item = {}) {
  const status = normalizeCoverageStatus(item.status);
  return {
    field,
    status,
    reason: clean(item.reason) || defaultCoverageReason(status),
    evidenceCount: readNonNegativeInt(item.evidenceCount ?? item.sourceCount),
    sourceCount: readNonNegativeInt(item.sourceCount ?? item.evidenceCount),
    evidenceUrls: normalizeUrls(item.evidenceUrls || item.urls),
    priority: FIELD_PRIORITIES[field] || 50
  };
}

function normalizeCoverageStatus(value) {
  const status = clean(value).toLowerCase();
  if (status === "conflict") return "conflicted";
  return COVERAGE_STATUSES.has(status) ? status : "weak";
}

function readStructuredFieldValue(field, material = {}, entry = {}) {
  const materialSections = material.sections && typeof material.sections === "object"
    ? material.sections
    : {};
  const entrySections = entry.sections && typeof entry.sections === "object"
    ? entry.sections
    : {};
  if (field === "公司简介") {
    return clean(
      materialSections[field]
      || material.companyIntro
      || entrySections[field]
      || entry.companyIntro
      || entry.summary
    );
  }
  if (field === "投资领域") {
    return clean(
      materialSections[field]
      || entrySections[field]
      || entry.companyIntroData?.basicInfo?.投资领域
      || entry.companyIntroData?.basicInfo?.industry
    );
  }
  if (field === "CEO") {
    return clean(
      materialSections[field]
      || entrySections[field]
      || entry.companyIntroData?.basicInfo?.CEO
      || entry.companyIntroData?.basicInfo?.ceo
    );
  }
  return clean(materialSections[field] || entrySections[field]);
}

function evidenceRank(status) {
  return {
    conflict: 5,
    verified: 4,
    single: 3,
    pending: 2,
    weak: 1
  }[String(status || "")] || 0;
}

function evidenceReason(status, sourceCount) {
  if (status === "sufficient") return "字段已有一手来源或多来源证据";
  if (status === "conflicted") return "字段证据存在冲突，需要定向补搜";
  if (sourceCount > 0) return "字段只有单一或较弱来源，需要补强";
  return "字段值缺少可核验证据";
}

function countEvidenceSources(evidence = {}) {
  return new Set(
    (Array.isArray(evidence.sources) ? evidence.sources : [])
      .map((source) => clean(source?.url || source?.sourceId || source?.sourcePath))
      .filter(Boolean)
  ).size;
}

function findQueryGroupForField(field, queryGroups = QUERY_GROUPS) {
  return queryGroups.find((group) => group.fields.includes(field));
}

function defaultCoverageReason(status) {
  if (status === "sufficient") return "字段证据充分";
  if (status === "conflicted") return "字段证据存在冲突";
  if (status === "missing") return "字段缺少证据";
  return "字段证据较弱";
}

function normalizeUrls(values) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values])
      .map(clean)
      .filter((value) => /^https?:\/\//i.test(value))
  )).slice(0, 6);
}

function normalizeFields(values) {
  return Array.from(new Set((Array.isArray(values) ? values : []).map(clean).filter(Boolean)));
}

function readNonNegativeInt(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function clean(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

module.exports = {
  FIELD_PRIORITIES,
  QUERY_GROUPS,
  createCompanyResearchFieldCoverageService
};
