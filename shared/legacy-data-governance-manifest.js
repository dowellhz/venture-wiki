"use strict";

const LIFECYCLE_STATUSES = Object.freeze({
  ACTIVE: "active",
  BACKFILLED: "backfilled",
  OBSERVING: "observing",
  READY_TO_RETIRE: "ready_to_retire",
  RETIRED: "retired"
});

const EXIT_GATE_CODES = Object.freeze({
  NO_BLOCKING_DEBT: "no_blocking_debt",
  NO_REPAIRABLE_DEBT: "no_repairable_debt",
  NO_DRY_RUN_CHANGES: "no_dry_run_changes",
  RUNTIME_FALLBACK_REMOVED: "runtime_fallback_removed",
  CANONICAL_WRITE_TESTS_PRESENT: "canonical_write_tests_present",
  OBSERVATION_WINDOW_SATISFIED: "observation_window_satisfied",
  BACKFILL_APPLY_DISABLED_AFTER_RETIRE: "backfill_apply_disabled_after_retire"
});

const LEGACY_DATA_GOVERNANCE_DOMAINS = Object.freeze({
  "report-entry": Object.freeze({
    domain: "report-entry",
    lifecycleStatus: LIFECYCLE_STATUSES.OBSERVING,
    allowApply: true,
    deterministicDebtOnly: true,
    semanticDebtBlocksExit: false,
    auditRuleCodes: Object.freeze([
      "entry.record.missing",
      "entry.report.render_mode_missing",
      "entry.report.id_missing",
      "entry.content.source_ids_invalid",
      "entry.content.preview_missing",
      "report.record.missing",
      "report.ref.entry_fields_missing",
      "report.ref.broken",
      "report.data.source_ids_available",
      "entry.content.ref_broken",
      "report.bytes.mismatch"
    ]),
    allowedBackfillFields: Object.freeze([
      "renderMode",
      "industryReportId",
      "companyIntroRef",
      "companyIntroBytes",
      "companyIntroPreview",
      "sourceIds"
    ]),
    forbiddenSemanticFields: Object.freeze([]),
    runtimeFallbackRemoved: true,
    canonicalWriteTests: Object.freeze([
      "tests/ingest-industry-report.test.js",
      "tests/api-entry-routes.test.js",
      "tests/postgres-wiki-store.test.js"
    ]),
    exitGates: Object.freeze(Object.values(EXIT_GATE_CODES))
  }),
  "source-link": Object.freeze({
    domain: "source-link",
    lifecycleStatus: LIFECYCLE_STATUSES.OBSERVING,
    allowApply: true,
    deterministicDebtOnly: true,
    semanticDebtBlocksExit: false,
    auditRuleCodes: Object.freeze([
      "source_link.entry_source_ids_invalid",
      "source_link.entry_source_missing",
      "source_link.source_used_by_invalid",
      "source_link.source_used_by_polluted",
      "source_link.reverse_link_missing",
      "source_link.entry_link_missing"
    ]),
    allowedBackfillFields: Object.freeze([
      "sourceIds",
      "sources.*.usedBy"
    ]),
    forbiddenSemanticFields: Object.freeze([
      "source.text",
      "source.verified",
      "source.summary"
    ]),
    runtimeFallbackRemoved: true,
    canonicalWriteTests: Object.freeze([
      "tests/entry-workflow-actions-source.test.js",
      "tests/source-link-legacy-normalizer.test.js"
    ]),
    exitGates: Object.freeze(Object.values(EXIT_GATE_CODES))
  }),
  "legacy-job-state": Object.freeze({
    domain: "legacy-job-state",
    lifecycleStatus: LIFECYCLE_STATUSES.OBSERVING,
    allowApply: true,
    deterministicDebtOnly: true,
    semanticDebtBlocksExit: false,
    auditRuleCodes: Object.freeze([
      "legacy_job_state.app_state_jobs_present",
      "legacy_job_state.job_table_missing_legacy_job",
      "legacy_job_state.job_payload_invalid",
      "legacy_job_state.job_duplicate_id"
    ]),
    allowedBackfillFields: Object.freeze([
      "wiki_jobs",
      "wiki_app_state.jobs"
    ]),
    forbiddenSemanticFields: Object.freeze([
      "job.status",
      "job.result"
    ]),
    runtimeFallbackRemoved: true,
    canonicalWriteTests: Object.freeze([
      "tests/postgres-job-store.test.js",
      "tests/job-store.test.js",
      "tests/legacy-job-state-normalizer.test.js"
    ]),
    exitGates: Object.freeze(Object.values(EXIT_GATE_CODES))
  }),
  "person-derived": Object.freeze({
    domain: "person-derived",
    lifecycleStatus: LIFECYCLE_STATUSES.OBSERVING,
    allowApply: true,
    deterministicDebtOnly: true,
    semanticDebtBlocksExit: false,
    auditRuleCodes: Object.freeze([
      "person_derived.facts_invalid",
      "person_derived.profile_missing",
      "person_derived.current_companies_stale",
      "person_derived.company_relations_stale",
      "person_derived.section_related_company_stale"
    ]),
    allowedBackfillFields: Object.freeze([
      "personProfile",
      "personProfile.currentCompanies",
      "personProfile.companyRelations",
      "personProfile.workHistory",
      "sections.关联公司"
    ]),
    forbiddenSemanticFields: Object.freeze([
      "personFacts",
      "sections.人物简介"
    ]),
    runtimeFallbackRemoved: true,
    canonicalWriteTests: Object.freeze([
      "tests/person-fact-model-core.test.js",
      "tests/person-derived-legacy-normalizer.test.js"
    ]),
    exitGates: Object.freeze(Object.values(EXIT_GATE_CODES))
  }),
  "company-profile": Object.freeze({
    domain: "company-profile",
    lifecycleStatus: LIFECYCLE_STATUSES.OBSERVING,
    allowApply: true,
    deterministicDebtOnly: true,
    semanticDebtBlocksExit: false,
    auditRuleCodes: Object.freeze([
      "company_profile.intro_data_invalid",
      "company_profile.basic_info_container_missing",
      "company_profile.company_aliases_invalid",
      "company_profile.aliases_invalid",
      "company_profile.basic_info_company_name_missing"
    ]),
    allowedBackfillFields: Object.freeze([
      "companyIntroData",
      "companyIntroData.basicInfo",
      "companyIntroData.basicInfo.公司名称",
      "companyAliases",
      "aliases"
    ]),
    forbiddenSemanticFields: Object.freeze([
      "companyIntroData.basicInfo.CEO",
      "companyIntroData.financingHistory",
      "companyIntroData.financialData",
      "companyIntroData.risks"
    ]),
    runtimeFallbackRemoved: true,
    canonicalWriteTests: Object.freeze([
      "tests/company-profile-legacy-normalizer.test.js",
      "tests/company-intro-schema-core.test.js",
      "tests/company-name-normalizer.test.js"
    ]),
    exitGates: Object.freeze(Object.values(EXIT_GATE_CODES))
  })
});

const LEGACY_DATA_DOMAIN_ORDER = Object.freeze(Object.keys(LEGACY_DATA_GOVERNANCE_DOMAINS));

function getLegacyDataGovernanceDomain(domain) {
  return LEGACY_DATA_GOVERNANCE_DOMAINS[domain] || null;
}

function listLegacyDataGovernanceDomains() {
  return LEGACY_DATA_DOMAIN_ORDER.map((domain) => LEGACY_DATA_GOVERNANCE_DOMAINS[domain]);
}

function assertValidLegacyDataGovernanceManifest(manifest = LEGACY_DATA_GOVERNANCE_DOMAINS) {
  const errors = [];
  for (const [domain, config] of Object.entries(manifest)) {
    if (config.domain !== domain) errors.push(`${domain}: domain field must match key`);
    if (!Object.values(LIFECYCLE_STATUSES).includes(config.lifecycleStatus)) errors.push(`${domain}: invalid lifecycleStatus`);
    if (!Array.isArray(config.auditRuleCodes) || !config.auditRuleCodes.length) errors.push(`${domain}: auditRuleCodes required`);
    if (!Array.isArray(config.allowedBackfillFields)) errors.push(`${domain}: allowedBackfillFields required`);
    if (!Array.isArray(config.forbiddenSemanticFields)) errors.push(`${domain}: forbiddenSemanticFields required`);
    if (typeof config.runtimeFallbackRemoved !== "boolean") errors.push(`${domain}: runtimeFallbackRemoved must be boolean`);
    if (!Array.isArray(config.canonicalWriteTests) || !config.canonicalWriteTests.length) errors.push(`${domain}: canonicalWriteTests required`);
    if (!Array.isArray(config.exitGates) || !config.exitGates.length) errors.push(`${domain}: exitGates required`);
  }
  return { ok: errors.length === 0, errors };
}

module.exports = {
  EXIT_GATE_CODES,
  LEGACY_DATA_DOMAIN_ORDER,
  LEGACY_DATA_GOVERNANCE_DOMAINS,
  LIFECYCLE_STATUSES,
  assertValidLegacyDataGovernanceManifest,
  getLegacyDataGovernanceDomain,
  listLegacyDataGovernanceDomains
};
