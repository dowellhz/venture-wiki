"use strict";

// Persisted queue identifiers shared by producers, runtime ownership and the ingest worker.
// Keep this contract free of handlers so inspecting the queue never loads business services.
module.exports = Object.freeze({
  INGEST_MATERIALS_JOB_TYPE: "ingest-materials",
  PERSON_CEO_ENRICHMENT_JOB_TYPE: "person-ceo-enrichment",
  PERSON_ENRICHMENT_JOB_TYPE: "person-enrichment",
  COMPANY_CEO_RECOVERY_JOB_TYPE: "company-ceo-recovery",
  VECTOR_INDEX_JOB_TYPE: "material-vector-index",
  ENTRY_SEARCH_INDEX_JOB_TYPE: "entry-search-index",
  SOURCE_VECTOR_CLEANUP_JOB_TYPE: "source-vector-cleanup",
  WIKI_LINT_JOB_TYPE: "wiki-lint",
  WIKI_LINT_FACT_AUDIT_JOB_TYPE: "wiki-lint-fact-audit",
  REMEDIATION_JOB_TYPE: "wiki-lint-remediation",
  INDUSTRY_RESEARCH_DRAFT_REAUDIT_JOB_TYPE: "industry-research-draft-reaudit",
  COMPANY_DIRECTORY_CLASSIFICATION_JOB_TYPE: "company-directory-classification",
  COMPANY_PROFILE_REMEDIATION_JOB_TYPE: "company-profile-remediation",
  KNOWLEDGE_GAP_RESEARCH_JOB_TYPE: "knowledge-gap-research",
  WEB_CORPUS_FRONTIER_JOB_TYPE: "web-corpus-frontier",
  ENTRY_PUBLICATION_EFFECTS_JOB_TYPE: "entry-publication-effects",
  ENTRY_REGENERATION_JOB_TYPE: "entry-regenerate",
  MEETING_PREP_JOB_TYPE: "meeting-prep",
  MEETING_SUM_JOB_TYPE: "meeting-sum",
  WIKI_LINT_RESEARCH_JOB_TYPE: "wiki-lint-research"
});
