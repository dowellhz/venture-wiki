"use strict";

const PREDICATES = Object.freeze({
  person_current_role_at_company: define({
    subjectTypes: ["person"],
    objectTypes: ["company"],
    label: "现任职于",
    inverseLabel: "现任人物",
    trustTiers: ["authoritative", "extracted"],
    visibilityPolicy: "authoritative_or_independent"
  }),
  person_past_role_at_company: define({
    subjectTypes: ["person"],
    objectTypes: ["company"],
    label: "曾任职于",
    inverseLabel: "历史人物",
    trustTiers: ["authoritative", "extracted"],
    visibilityPolicy: "authoritative_or_independent"
  }),
  person_founded_company: define({
    subjectTypes: ["person"],
    objectTypes: ["company"],
    label: "创立",
    inverseLabel: "创始人",
    trustTiers: ["authoritative", "extracted"],
    visibilityPolicy: "authoritative_or_independent"
  }),
  person_associated_with_company: define({
    subjectTypes: ["person"],
    objectTypes: ["company"],
    label: "关联公司",
    inverseLabel: "关联人物",
    trustTiers: ["authoritative", "curated"],
    visibilityPolicy: "authoritative_or_independent"
  }),
  company_classified_as_industry: define({
    subjectTypes: ["company"],
    objectTypes: ["industry"],
    label: "属于行业",
    inverseLabel: "相关公司",
    trustTiers: ["authoritative", "curated"],
    visibilityPolicy: "domain_record"
  }),
  company_uses_technology: define({
    subjectTypes: ["company"],
    objectTypes: ["technology"],
    label: "采用技术",
    inverseLabel: "采用公司",
    trustTiers: ["extracted"],
    allowsAiExtraction: true,
    autoAccept: false
  }),
  company_offers_product: define({
    subjectTypes: ["company"],
    objectTypes: ["product"],
    label: "提供产品",
    inverseLabel: "所属公司",
    trustTiers: ["extracted"],
    allowsAiExtraction: true,
    autoAccept: false
  }),
  company_competes_with_company: define({
    subjectTypes: ["company"],
    objectTypes: ["company"],
    label: "竞争公司",
    inverseLabel: "竞争公司",
    trustTiers: ["extracted", "curated"],
    allowsAiExtraction: true,
    autoAccept: false,
    symmetric: true
  }),
  company_has_customer: define({
    subjectTypes: ["company"],
    objectTypes: ["company"],
    label: "服务客户",
    inverseLabel: "供应商",
    trustTiers: ["extracted", "curated"],
    allowsAiExtraction: true,
    autoAccept: false
  }),
  company_targets_customer_segment: define({
    subjectTypes: ["company"],
    objectTypes: ["customer_segment"],
    label: "面向客户群",
    inverseLabel: "服务公司",
    trustTiers: ["extracted"],
    allowsAiExtraction: true,
    autoAccept: false
  }),
  company_raised_funding: define({
    subjectTypes: ["company"],
    objectTypes: ["funding_event"],
    label: "完成融资",
    inverseLabel: "融资公司",
    trustTiers: ["authoritative"],
    visibilityPolicy: "authoritative_or_independent"
  }),
  funding_event_has_investor: define({
    subjectTypes: ["funding_event"],
    objectTypes: ["investor"],
    label: "投资方",
    inverseLabel: "参与融资",
    trustTiers: ["authoritative"],
    visibilityPolicy: "authoritative_or_independent"
  }),
  report_analyzes_paper: define({
    subjectTypes: ["report"],
    objectTypes: ["paper"],
    label: "解读论文",
    inverseLabel: "相关解读",
    trustTiers: ["authoritative"],
    queryGroup: "related_content",
    visibilityPolicy: "domain_record",
    sourceSubtype: "paper_analysis"
  }),
  report_profiles_company: define({
    subjectTypes: ["report"],
    objectTypes: ["company"],
    label: "分析公司",
    inverseLabel: "相关招股书解读",
    trustTiers: ["authoritative"],
    queryGroup: "related_content",
    visibilityPolicy: "domain_record",
    sourceSubtype: "prospectus_analysis"
  }),
  report_covers_industry: define({
    subjectTypes: ["report"],
    objectTypes: ["industry"],
    label: "覆盖行业",
    inverseLabel: "相关研究",
    trustTiers: ["authoritative", "curated"],
    queryGroup: "related_content",
    visibilityPolicy: "domain_record",
    sourceSubtype: "research_report"
  }),
  brief_covers_company: define({
    subjectTypes: ["brief"],
    objectTypes: ["company"],
    label: "覆盖公司",
    inverseLabel: "相关融资速递",
    trustTiers: ["authoritative"],
    queryGroup: "related_content",
    visibilityPolicy: "domain_record",
    sourceSubtype: "weekly_financing"
  }),
  brief_summarizes_funding_event: define({
    subjectTypes: ["brief"],
    objectTypes: ["funding_event"],
    label: "汇总融资事件",
    inverseLabel: "相关融资速递",
    trustTiers: ["authoritative"],
    queryGroup: "related_content",
    visibilityPolicy: "domain_record",
    sourceSubtype: "weekly_financing"
  }),
  brief_covers_industry: define({
    subjectTypes: ["brief"],
    objectTypes: ["industry"],
    label: "覆盖行业",
    inverseLabel: "相关融资速递",
    trustTiers: ["authoritative"],
    queryGroup: "related_content",
    visibilityPolicy: "domain_record",
    sourceSubtype: "weekly_financing"
  }),
  report_discusses_topic: define({
    subjectTypes: ["report"],
    objectTypes: ["topic"],
    label: "讨论主题",
    inverseLabel: "相关报告",
    trustTiers: ["extracted"],
    allowsAiExtraction: true,
    autoAccept: false,
    queryGroup: "related_content",
    visibilityPolicy: "single_quote",
    sourceSubtype: "research_report"
  }),
  report_mentions_company: define({
    subjectTypes: ["report"],
    objectTypes: ["company"],
    label: "提及公司",
    inverseLabel: "被报告提及",
    trustTiers: ["extracted"],
    allowsAiExtraction: true,
    autoAccept: false,
    queryGroup: "related_content",
    visibilityPolicy: "single_quote",
    sourceSubtype: "research_report"
  }),
  report_mentions_person: define({
    subjectTypes: ["report"],
    objectTypes: ["person"],
    label: "提及人物",
    inverseLabel: "被报告提及",
    trustTiers: ["extracted"],
    allowsAiExtraction: true,
    autoAccept: false,
    queryGroup: "related_content",
    visibilityPolicy: "single_quote",
    sourceSubtype: "research_report"
  }),
  report_analyzes_funding_event: define({
    subjectTypes: ["report"],
    objectTypes: ["funding_event"],
    label: "分析融资事件",
    inverseLabel: "相关分析",
    trustTiers: ["extracted", "curated"],
    allowsAiExtraction: true,
    autoAccept: false,
    queryGroup: "related_content",
    visibilityPolicy: "single_quote",
    sourceSubtype: "research_report"
  }),
  report_contextualizes_company: define({
    subjectTypes: ["report"],
    objectTypes: ["company"],
    label: "解释公司背景",
    inverseLabel: "相关行业背景",
    trustTiers: ["extracted", "curated"],
    allowsPlannerSelection: true,
    autoAccept: false,
    relationClass: "editorial",
    queryGroup: "related_content",
    visibilityPolicy: "content_audit",
    lifecyclePolicy: "owner_and_target_revision",
    sourceSubtype: "research_report"
  }),
  report_mentions_technology: define({
    subjectTypes: ["report"],
    objectTypes: ["technology"],
    label: "提及技术",
    inverseLabel: "相关报告",
    trustTiers: ["extracted"],
    allowsAiExtraction: true,
    autoAccept: false,
    queryGroup: "related_content",
    visibilityPolicy: "single_quote",
    sourceSubtype: "research_report"
  }),
  report_mentions_standard: define({
    subjectTypes: ["report"],
    objectTypes: ["standard"],
    label: "提及标准",
    inverseLabel: "相关报告",
    trustTiers: ["extracted"],
    allowsAiExtraction: true,
    autoAccept: false,
    queryGroup: "related_content",
    visibilityPolicy: "single_quote",
    sourceSubtype: "research_report"
  }),
  content_supplements_content: editorial({
    label: "补充",
    inverseLabel: "由其补充"
  }),
  content_updates_content: editorial({
    label: "更新",
    inverseLabel: "由其更新"
  }),
  content_compares_with_content: editorial({
    label: "对比",
    inverseLabel: "对比",
    symmetric: true
  }),
  content_applies_content: editorial({
    label: "应用",
    inverseLabel: "被其应用"
  }),
  content_explains_content: editorial({
    label: "解释",
    inverseLabel: "由其解释"
  }),
  content_contradicts_content: editorial({
    label: "矛盾",
    inverseLabel: "矛盾",
    symmetric: true,
    manualReviewOnly: true
  })
});

function getPredicateDefinition(predicate) {
  return PREDICATES[String(predicate || "").trim()] || null;
}

function validateAssertion(assertion, nodesById) {
  const definition = getPredicateDefinition(assertion?.predicate);
  if (!definition) return { ok: false, error: `unsupported relation predicate: ${assertion?.predicate || ""}` };
  const subject = nodesById.get(assertion.subjectNodeId);
  const object = nodesById.get(assertion.objectNodeId);
  if (!subject || !object) return { ok: false, error: "relation assertion references missing nodes" };
  if (!isKnowledgeNode(subject) || !isKnowledgeNode(object)) {
    return { ok: false, error: "sources and radar candidates cannot become content relation nodes" };
  }
  if (!definition.subjectTypes.includes(subject.displayType)) {
    return { ok: false, error: `${assertion.predicate} does not accept subject type ${subject.displayType}` };
  }
  if (!definition.objectTypes.includes(object.displayType)) {
    return { ok: false, error: `${assertion.predicate} does not accept object type ${object.displayType}` };
  }
  if (!definition.trustTiers.includes(assertion.trustTier)) {
    return { ok: false, error: `${assertion.predicate} does not accept trust tier ${assertion.trustTier}` };
  }
  return { ok: true, definition };
}

function isKnowledgeNode(node = {}) {
  const displayType = String(node.displayType || node.type || "").trim();
  const refType = String(node.canonicalRefType || node.refType || "").trim();
  if (displayType === "source" || displayType === "radar_candidate") return false;
  return ![
    "source",
    "radar_candidate",
    "financing_radar_candidate",
    "us_radar_candidate"
  ].includes(refType);
}

function define(value) {
  return Object.freeze({
    symmetric: false,
    allowsAiExtraction: false,
    autoAccept: true,
    relationClass: "fact",
    queryGroup: "entity_fact",
    visibilityPolicy: "independent_sources",
    sourceSubtype: "",
    ...value
  });
}

function editorial(value) {
  return define({
    subjectTypes: ["report", "brief"],
    objectTypes: ["report", "brief"],
    trustTiers: ["extracted", "curated"],
    allowsPlannerSelection: true,
    autoAccept: false,
    relationClass: "editorial",
    queryGroup: "related_content",
    visibilityPolicy: "content_audit",
    lifecyclePolicy: "owner_and_target_revision",
    ...value
  });
}

module.exports = {
  PREDICATES,
  getPredicateDefinition,
  isKnowledgeNode,
  validateAssertion
};
