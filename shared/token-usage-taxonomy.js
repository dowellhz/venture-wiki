"use strict";

const TOKEN_USAGE_DOMAINS = Object.freeze([
  "联网检索",
  "企业研究",
  "海外雷达",
  "融资雷达",
  "投融资报告",
  "行业研究",
  "人物研究",
  "问答",
  "内容与演示",
  "质量审计",
  "模型运维",
  "其他"
]);

const DOMAIN_SET = new Set(TOKEN_USAGE_DOMAINS);

const LEGACY_TYPE_DOMAINS = new Map(Object.entries({
  "联网检索": "联网检索",
  "公司研究": "企业研究",
  "入库生成": "企业研究",
  "公司分类": "企业研究",
  "来源审校": "企业研究",
  "US 公司": "海外雷达",
  "US 雷达": "海外雷达",
  "海外": "海外雷达",
  "融资雷达证据评估": "融资雷达",
  "投融资报告": "投融资报告",
  "融资报告分类": "投融资报告",
  "融资周报": "投融资报告",
  "融资月报": "投融资报告",
  "行业研究": "行业研究",
  "人物清洗": "人物研究",
  "人物入库": "人物研究",
  "问答": "问答",
  "文档整理": "内容与演示",
  "PPT 生成": "内容与演示",
  "摘要": "内容与演示",
  "检索蒸馏": "内容与演示",
  "内容关系": "内容与演示",
  "Wiki Lint": "质量审计",
  "模型测试": "模型运维"
}).map(([key, value]) => [normalizeKey(key), value]));

const OPERATION_DOMAINS = new Map(Object.entries({
  web_search: "联网检索",
  web_search_generic: "联网检索",
  crawler_page_content_validation: "联网检索",
  research_plan: "联网检索",
  entry_search_document_distillation: "内容与演示",

  field_group: "企业研究",
  field: "企业研究",
  basic_info: "企业研究",
  analysis: "企业研究",
  company_source_relevance: "企业研究",
  company_research_group: "企业研究",
  company_directory_category_classification: "企业研究",
  source_translation: "企业研究",
  field_translation: "企业研究",
  shared_company_funding_participant_review: "企业研究",
  financing_candidate_name_correction: "企业研究",

  us_company_radar_normalize: "海外雷达",
  us_company_discovery_event_extract: "海外雷达",
  us_company_radar_source_correction: "海外雷达",
  us_company_historical_funding_review: "海外雷达",

  financing_radar_manual_evidence_evaluation: "融资雷达",

  financing_investment_analysis_planning: "投融资报告",
  financing_report_fact_audit: "投融资报告",
  financing_report_chart_plan: "投融资报告",
  financing_topic_classification: "投融资报告",
  weekly_financing_report_repair: "投融资报告",
  monthly_financing_report_repair: "投融资报告",

  industry_research_plan: "行业研究",
  industry_research_evidence_audit: "行业研究",
  industry_research_evidence_audit_protocol_repair: "行业研究",
  industry_paper_analysis: "行业研究",
  industry_paper_analysis_repair: "行业研究",
  prospectus_analysis_module: "行业研究",
  prospectus_analysis_module_structured: "行业研究",
  prospectus_company_identity_resolution: "行业研究",
  prospectus_fact_audit: "行业研究",
  prospectus_research_dossier: "行业研究",
  prospectus_research_plan: "行业研究",
  prospectus_report_repair: "行业研究",
  prospectus_report_synthesis: "行业研究",

  person_duplicate_judge: "人物研究",
  person_fact_clean: "人物研究",
  person_seed_name_clean: "人物研究",
  person_ceo_name_extraction: "人物研究",

  qa: "问答",
  agentic_qa: "问答",
  agentic_search: "问答",
  agentic_final: "问答",
  fast_entry_deepseek: "问答",
  general_fallback: "问答",
  legal_document_answer: "问答",
  legal_document_answer_review: "问答",
  legal_query_rewrite: "问答",

  markdown_polish: "内容与演示",
  markdown_summary: "内容与演示",
  content_connection_planning: "内容与演示",
  content_relation_extraction: "内容与演示",
  entry_presentation_plan: "内容与演示",
  entry_presentation_plan_repair: "内容与演示",
  entry_presentation_investment_insight_extraction: "内容与演示",
  meeting_sum_request_parse: "内容与演示",
  meeting_sum_document_analysis: "内容与演示",
  meeting_sum_document_coverage_audit: "内容与演示",
  meeting_sum_material_digest: "内容与演示",
  meeting_sum_material_digest_audit: "内容与演示",
  meeting_sum_research_analysis: "内容与演示",
  meeting_sum_report_synthesis: "内容与演示",

  wiki_lint_ai_fact_review: "质量审计",
  wiki_lint_ai_patch: "质量审计",

  connection_test: "模型运维",
  model_connection_test_main: "模型运维",
  model_connection_test_search: "模型运维",
  web_search_connection_test: "模型运维"
}).map(([key, value]) => [normalizeKey(key), value]));

function resolveUsageDomain(detail = {}) {
  const explicitDomain = String(detail.domain || detail.usageDomain || "").trim();
  if (DOMAIN_SET.has(explicitDomain)) return explicitDomain;
  const operationDomain = OPERATION_DOMAINS.get(normalizeKey(detail.operation));
  if (operationDomain) return operationDomain;
  const legacyDomain = LEGACY_TYPE_DOMAINS.get(normalizeKey(detail.type || detail.usageType));
  return legacyDomain || "其他";
}

function classifyTokenUsage({ domain = "", type = "", operation = "" } = {}) {
  const explicitDomain = String(domain || "").trim();
  if (DOMAIN_SET.has(explicitDomain)) {
    return { domain: explicitDomain, source: "explicit_domain" };
  }
  const operationDomain = OPERATION_DOMAINS.get(normalizeKey(operation));
  if (operationDomain) return { domain: operationDomain, source: "operation_registry" };
  const legacyDomain = LEGACY_TYPE_DOMAINS.get(normalizeKey(type));
  if (legacyDomain) return { domain: legacyDomain, source: "legacy_type" };
  return { domain: "其他", source: "fallback" };
}

function normalizeKey(value) {
  return String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

module.exports = {
  TOKEN_USAGE_DOMAINS,
  classifyTokenUsage,
  resolveUsageDomain
};
