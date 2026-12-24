"use strict";

const jobs = require("./contracts/ingest-worker-job-types.js");
const { createRuntimeUnitCatalog } = require("./runtime-unit.js");

const LIFECYCLE = Object.freeze({
  health: true,
  gracefulShutdown: true,
  independentConcurrency: true
});
const POSTGRES_CONFIG = Object.freeze({ name: "DATABASE_URL", secret: true });
const INTERNAL_TOKEN_CONFIG = Object.freeze({ name: "INTERNAL_API_TOKEN", secret: true });

const PRODUCTION_RUNTIME_UNITS = Object.freeze([
  unit({
    name: "wiki-api",
    kind: "api",
    entrypoints: [primary("server.mjs")],
    capabilities: ["control", "query", "entry-command"],
    requiredConfig: [POSTGRES_CONFIG, INTERNAL_TOKEN_CONFIG],
    healthChecks: [health("postgres", "platform-storage", "postgres-readiness")],
    conflictsWith: ["legacy-api-job-owner"],
    compatibilityExit: exit("API recovery mode disabled for one release window", "legacy-api-job-owner"),
    resourceProfile: "latency-sensitive"
  }),
  unit({
    name: "content-worker",
    entrypoints: [
      primary("scripts/content-worker.mjs"),
      compatibility("scripts/ingest-worker.mjs"),
      compatibility("scripts/industry-document-worker.mjs"),
      compatibility("scripts/entry-presentation-worker.mjs")
    ],
    jobTypes: [
      jobs.INGEST_MATERIALS_JOB_TYPE,
      jobs.ENTRY_REGENERATION_JOB_TYPE,
      jobs.MEETING_PREP_JOB_TYPE,
      jobs.MEETING_SUM_JOB_TYPE,
      "industry-paper-analysis",
      "industry-prospectus-analysis",
      jobs.INDUSTRY_RESEARCH_DRAFT_REAUDIT_JOB_TYPE,
      "entry-presentation-generate"
    ],
    capabilities: ["research", "generation", "quality", "entry-command"],
    requiredConfig: [POSTGRES_CONFIG, INTERNAL_TOKEN_CONFIG],
    healthChecks: [health("postgres", "platform-storage", "postgres-readiness"), health("job-queue", "content-worker", "job-claim")],
    conflictsWith: ["legacy-content-job-owner"],
    compatibilityExit: exit("all content job types observed on the target owner for one release window", "legacy-content-job-owner"),
    scheduledTasks: ["batch-ingest-drain"],
    resourceProfile: "compute-and-network-heavy"
  }),
  unit({
    name: "radar-cn-worker",
    entrypoints: [compatibility("scripts/financing-radar-worker.mjs")],
    jobTypes: ["financing-radar-scan"],
    scheduledTasks: ["financing-radar-discovery", "financing-radar-auto-ingest"],
    capabilities: ["cn-radar", "cn-chromium-search"],
    requiredConfig: [POSTGRES_CONFIG, INTERNAL_TOKEN_CONFIG],
    healthChecks: [health("postgres", "platform-storage", "postgres-readiness"), health("cn-search", "radar-cn-worker", "chromium-search")],
    conflictsWith: ["legacy-cn-radar-owner"],
    compatibilityExit: exit("CN scan and auto-ingest complete without duplicate effects for one release window", "legacy-cn-radar-owner"),
    resourceProfile: "cn-search-rate-limited"
  }),
  unit({
    name: "radar-overseas-worker",
    entrypoints: [compatibility("scripts/us-company-radar-worker.mjs")],
    jobTypes: ["us-company-radar-processing", "us-company-historical-funding-review"],
    scheduledTasks: ["overseas-radar-discovery", "overseas-profile-processing"],
    capabilities: ["overseas-radar", "overseas-profile", "english-bing-direct"],
    requiredConfig: [POSTGRES_CONFIG, INTERNAL_TOKEN_CONFIG],
    healthChecks: [health("postgres", "platform-storage", "postgres-readiness"), health("overseas-search", "radar-overseas-worker", "bing-direct")],
    conflictsWith: ["legacy-overseas-radar-owner"],
    compatibilityExit: exit("overseas discovery and profile jobs complete on the target owner for one release window", "legacy-overseas-radar-owner"),
    resourceProfile: "overseas-search-rate-limited"
  }),
  unit({
    name: "knowledge-maintenance-worker",
    entrypoints: [
      primary("scripts/knowledge-maintenance-worker.mjs"),
      compatibility("scripts/knowledge-maintenance-job-worker.mjs"),
      compatibility("scripts/wiki-lint-worker.mjs"),
      compatibility("scripts/person/person-duplicate-judge-worker.mjs")
    ],
    jobTypes: [
      jobs.PERSON_CEO_ENRICHMENT_JOB_TYPE,
      jobs.PERSON_ENRICHMENT_JOB_TYPE,
      jobs.COMPANY_CEO_RECOVERY_JOB_TYPE,
      jobs.VECTOR_INDEX_JOB_TYPE,
      jobs.ENTRY_SEARCH_INDEX_JOB_TYPE,
      jobs.SOURCE_VECTOR_CLEANUP_JOB_TYPE,
      jobs.WIKI_LINT_JOB_TYPE,
      jobs.WIKI_LINT_FACT_AUDIT_JOB_TYPE,
      jobs.REMEDIATION_JOB_TYPE,
      jobs.WIKI_LINT_RESEARCH_JOB_TYPE,
      jobs.ENTRY_PUBLICATION_EFFECTS_JOB_TYPE,
      jobs.COMPANY_DIRECTORY_CLASSIFICATION_JOB_TYPE,
      jobs.COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
      jobs.KNOWLEDGE_GAP_RESEARCH_JOB_TYPE,
      jobs.WEB_CORPUS_FRONTIER_JOB_TYPE
    ],
    scheduledTasks: [
      "outbox-dispatch",
      "person-duplicate-judge",
      "wiki-lint-scan",
      "content-relation-projection",
      "recommendation-generation",
      "stale-draft-archival"
    ],
    capabilities: ["lint", "indexing", "identity-projection", "knowledge-repair"],
    requiredConfig: [POSTGRES_CONFIG, INTERNAL_TOKEN_CONFIG],
    healthChecks: [health("postgres", "platform-storage", "postgres-readiness"), health("job-queue", "knowledge-maintenance-worker", "job-claim")],
    conflictsWith: ["legacy-maintenance-job-owner"],
    compatibilityExit: exit("maintenance schedulers and job types have one target owner for one release window", "legacy-maintenance-job-owner"),
    resourceProfile: "background-low-priority"
  }),
  unit({
    name: "report-delivery-worker",
    entrypoints: [
      primary("scripts/report-delivery-worker.mjs"),
      compatibility("scripts/financing-report-worker.mjs")
    ],
    jobTypes: [
      "weekly-financing-email-delivery",
      "monthly-financing-email-delivery",
      "weekly-financing-generate",
      "weekly-financing-research",
      "financing-report-scheduled-run"
    ],
    scheduledTasks: ["weekly-financing-report", "monthly-financing-report", "semiannual-financing-report"],
    capabilities: ["report-freeze", "rendering", "delivery-outbox"],
    requiredConfig: [POSTGRES_CONFIG, INTERNAL_TOKEN_CONFIG],
    healthChecks: [health("postgres", "platform-storage", "postgres-readiness"), health("delivery", "report-delivery-worker", "delivery-outbox")],
    conflictsWith: ["legacy-report-delivery-owner"],
    compatibilityExit: exit("scheduled reports and delivery jobs complete idempotently for one release window", "legacy-report-delivery-owner"),
    resourceProfile: "scheduled-external-effects"
  })
]);

function createProductionRuntimeUnitCatalog() {
  return createRuntimeUnitCatalog({ units: PRODUCTION_RUNTIME_UNITS });
}

function describeProductionRuntimeUnit(name) {
  const unit = createProductionRuntimeUnitCatalog().get(name);
  if (!unit) return null;
  return Object.freeze({
    name: unit.name,
    kind: unit.kind,
    contractVersion: unit.contractVersion,
    capabilityVersion: unit.capabilityVersion,
    capabilities: unit.capabilities,
    healthChecks: Object.freeze(unit.healthChecks.map((check) => check.name))
  });
}

function describeProductionRuntimeContracts() {
  return Object.freeze(Object.fromEntries([...createProductionRuntimeUnitCatalog().describe()]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((runtimeUnit) => [runtimeUnit.name, Object.freeze({
      contractVersion: runtimeUnit.contractVersion,
      capabilityVersion: runtimeUnit.capabilityVersion
    })])));
}

function unit(definition) {
  return Object.freeze({
    version: "1",
    kind: "worker",
    entrypoints: [],
    jobTypes: [],
    scheduledTasks: [],
    capabilities: [],
    requiredConfig: [],
    healthChecks: [],
    conflictsWith: [],
    compatibilityExit: {},
    contractVersion: "1",
    capabilityVersion: "1",
    lifecycle: LIFECYCLE,
    ...definition
  });
}

function health(name, owner, capability) {
  return Object.freeze({ name, owner, capability });
}

function exit(condition, rollbackOwner) {
  return Object.freeze({ condition, observationWindow: "one-release-window", rollbackOwner });
}

function primary(path) {
  return Object.freeze({ path, mode: "primary" });
}

function compatibility(path) {
  return Object.freeze({ path, mode: "compatibility" });
}

module.exports = {
  PRODUCTION_RUNTIME_UNITS,
  createProductionRuntimeUnitCatalog,
  describeProductionRuntimeContracts,
  describeProductionRuntimeUnit
};
