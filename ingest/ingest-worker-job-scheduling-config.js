"use strict";

const jobs = require("../core/contracts/ingest-worker-job-types.js");
const { resolveIngestPriority } = require("./ingest-job-protocol.js");

const MINUTE = 60 * 1000;

// Order breaks ties when overdue idle jobs rotate. Keep split-only jobs out of legacy leases.
const legacyJobs = [
  { type: jobs.INGEST_MATERIALS_JOB_TYPE },
  { type: jobs.PERSON_CEO_ENRICHMENT_JOB_TYPE, priority: 50 },
  { type: jobs.PERSON_ENRICHMENT_JOB_TYPE, priority: 50 },
  { type: jobs.COMPANY_CEO_RECOVERY_JOB_TYPE, priority: 55, maxWaitMs: 2 * MINUTE },
  { type: jobs.VECTOR_INDEX_JOB_TYPE, priority: 80, idle: true, maxWaitMs: 10 * MINUTE },
  { type: jobs.ENTRY_SEARCH_INDEX_JOB_TYPE, priority: 85, idle: true, maxWaitMs: 10 * MINUTE },
  { type: jobs.SOURCE_VECTOR_CLEANUP_JOB_TYPE, priority: 75, idle: true, maxWaitMs: 2 * MINUTE },
  { type: jobs.WIKI_LINT_JOB_TYPE, priority: 90, idle: true, maxWaitMs: 5 * MINUTE },
  { type: jobs.WIKI_LINT_FACT_AUDIT_JOB_TYPE, priority: 90, idle: true, maxWaitMs: 5 * MINUTE },
  { type: jobs.REMEDIATION_JOB_TYPE, priority: 90, idle: true, maxWaitMs: 5 * MINUTE },
  { type: jobs.INDUSTRY_RESEARCH_DRAFT_REAUDIT_JOB_TYPE, priority: 70, idle: true, maxWaitMs: 2 * MINUTE },
  { type: jobs.COMPANY_DIRECTORY_CLASSIFICATION_JOB_TYPE, priority: 65, idle: true, maxWaitMs: 2 * MINUTE },
  { type: jobs.COMPANY_PROFILE_REMEDIATION_JOB_TYPE, priority: 70, idle: true, maxWaitMs: 2 * MINUTE },
  { type: jobs.KNOWLEDGE_GAP_RESEARCH_JOB_TYPE, priority: 96, idle: true, maxWaitMs: 5 * MINUTE },
  {
    type: jobs.WEB_CORPUS_FRONTIER_JOB_TYPE, priority: 98, idle: true, background: true,
    maxWaitMs: 10 * MINUTE, timeoutMs: 2 * MINUTE
  }
];

const DEFAULT_JOB_TYPES = Object.freeze(legacyJobs.map(job => job.type));
const IDLE_ONLY_JOB_TYPES = Object.freeze(legacyJobs.filter(job => job.idle).map(job => job.type));
const BACKGROUND_ONLY_JOB_TYPES = Object.freeze(legacyJobs.filter(job => job.background).map(job => job.type));
const SPLIT_RUNTIME_MIGRATION_JOB_TYPES = Object.freeze([
  jobs.ENTRY_REGENERATION_JOB_TYPE,
  jobs.MEETING_PREP_JOB_TYPE,
  jobs.MEETING_SUM_JOB_TYPE,
  jobs.WIKI_LINT_RESEARCH_JOB_TYPE
]);

const CONTENT_OPTIONAL_JOB_TYPES = Object.freeze({
  entryPresentation: Object.freeze(["entry-presentation-generate"]),
  industryDocument: Object.freeze([
    "industry-paper-analysis",
    "industry-prospectus-analysis"
  ])
});

const policies = [
  ...legacyJobs,
  { type: jobs.ENTRY_PUBLICATION_EFFECTS_JOB_TYPE, priority: -200, weight: 5 }
];

function valuesByType(key) {
  return Object.freeze(Object.fromEntries(policies
    .filter(job => job[key] !== undefined)
    .map(job => [job.type, job[key]])));
}

const priorities = valuesByType("priority");

function resolveWorkerJobPriority(job = {}) {
  const payload = job.payload || {};
  if (String(payload.entryType || "") === "行业") return 0;
  const type = String(job.type || "");
  if (Object.hasOwn(priorities, type)) return priorities[type];
  const protocolPriority = resolveIngestPriority({ ...payload, jobId: job.id });
  return type === jobs.INGEST_MATERIALS_JOB_TYPE ? Math.min(protocolPriority, 49) : protocolPriority;
}

function isServerOwnedRunningFeishuJob(job = {}) {
  if (job.status !== "running") return false;
  const jobId = String(job.id || "");
  const channel = String(job.payload?.channel || "");
  return channel === "飞书" && (jobId.startsWith("job_feishu_") || jobId.startsWith("job_feishu_report_"));
}

module.exports = {
  BACKGROUND_ONLY_JOB_TYPES,
  CONTENT_OPTIONAL_JOB_TYPES,
  DEFAULT_JOB_EXECUTION_TIMEOUT_MS_BY_TYPE: valuesByType("timeoutMs"),
  DEFAULT_JOB_TYPE_WEIGHTS: valuesByType("weight"),
  DEFAULT_IDLE_JOB_MAX_WAIT_MS_BY_TYPE: valuesByType("maxWaitMs"),
  DEFAULT_JOB_TYPES,
  IDLE_ONLY_JOB_TYPES,
  SPLIT_RUNTIME_MIGRATION_JOB_TYPES,
  isServerOwnedRunningFeishuJob,
  resolveWorkerJobPriority
};
