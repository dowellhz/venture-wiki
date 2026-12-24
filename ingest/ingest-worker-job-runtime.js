"use strict";

const jobs = require("../core/contracts/ingest-worker-job-types.js");
const { isServerOwnedRunningFeishuJob, resolveWorkerJobPriority } = require("./ingest-worker-job-scheduling-config.js");
const { createIngestPipelineStep, runIngestPipeline } = require("./ingest-pipeline-runner.js");
const { recordMaterialVectorIndexPreparationFailure } = require("./material/material-vector-index-job.js");
const {
  IDENTITY_REQUIRED_CODE,
  PERSISTENCE_UNCONFIRMED_CODE,
  RECOVERY_CHECKPOINT_KEY,
  planMaterialVectorIndexRecovery
} = require("./material/material-vector-index-recovery.js");
const { runWikiLintJob } = require("./ingest-auto-lint-job.js");
const { runEntryRegenerationJob, runEntrySearchIndexJob, runSourceVectorCleanupJob } = require("../entry/public.js");
const {
  isCompanyProfileRemediationJob,
  isCompanyDirectoryClassificationJob,
  isCompanyCeoRecoveryJob,
  isCompanyCeoRecoveryJobDeferred
} = require("../company/public.js");

const handlers = Object.freeze({
  [jobs.INGEST_MATERIALS_JOB_TYPE]: runIngestMaterials,
  [jobs.ENTRY_PUBLICATION_EFFECTS_JOB_TYPE]: ({ job, context, runtime }) =>
    runtime.entryWorkflowService.runPublicationEffects({ job, context }),
  [jobs.MEETING_PREP_JOB_TYPE]: ({ job, context, runtime }) => runtime.resumeMeetingPrepJob(job, context),
  [jobs.MEETING_SUM_JOB_TYPE]: ({ job, context, runtime }) => runtime.resumeMeetingSumJob(job, context),
  [jobs.ENTRY_REGENERATION_JOB_TYPE]: ({ job, context, runtime }) => runEntryRegenerationJob({
    job, context,
    entryWorkflowService: runtime.entryWorkflowService,
    wikiLintService: runtime.wikiLintService,
    readClientState: runtime.readClientState
  }),
  [jobs.WIKI_LINT_RESEARCH_JOB_TYPE]: ({ job, context, runtime }) => runtime.researchWikiLintFinding(job.payload, context),
  [jobs.KNOWLEDGE_GAP_RESEARCH_JOB_TYPE]: ({ job, context, runtime }) => runtime.runKnowledgeGapResearch(job, context),
  [jobs.WEB_CORPUS_FRONTIER_JOB_TYPE]: ({ job, context, runtime }) => runtime.runWebCorpusFrontier(job, context),
  [jobs.VECTOR_INDEX_JOB_TYPE]: ({ job, context, runtime }) =>
    runBudgetedIndex(job, context, runtime, prepared => runMaterialVectorIndex(job, prepared, runtime)),
  [jobs.SOURCE_VECTOR_CLEANUP_JOB_TYPE]: ({ job, runtime }) =>
    runSourceVectorCleanupJob({ job, vectorStore: runtime.vectorStore }),
  [jobs.ENTRY_SEARCH_INDEX_JOB_TYPE]: ({ job, context, runtime }) =>
    runBudgetedIndex(job, context, runtime, prepared => runEntrySearchIndexJob({
      job,
      entrySearchIndexService: runtime.entrySearchIndexService,
      completionService: runtime.entrySearchIndexCompletionService,
      context: prepared
    })),
  [jobs.PERSON_ENRICHMENT_JOB_TYPE]: ({ job, context, runtime }) =>
    runtime.personCeoEnrichmentService.enrichPersonFromJob({ ...(job.payload || {}), jobId: job.id }, context),
  [jobs.PERSON_CEO_ENRICHMENT_JOB_TYPE]: ({ job, context, runtime }) =>
    runBudgetedPersonEnrichment(job, context, runtime, prepared =>
      runtime.personCeoEnrichmentService.enrichPersonFromJob({ ...(job.payload || {}), jobId: job.id }, prepared)),
  [jobs.COMPANY_CEO_RECOVERY_JOB_TYPE]: ({ job, context, runtime }) =>
    runtime.companyCeoRecoveryJobService.runJob({ job, context }),
  [jobs.REMEDIATION_JOB_TYPE]: ({ job, context, runtime }) =>
    runtime.wikiLintRemediationJobService.runJob({ job, context }),
  [jobs.WIKI_LINT_FACT_AUDIT_JOB_TYPE]: ({ job, context, runtime }) =>
    runtime.wikiLintFactAuditJobService.runJob({ job, context }),
  [jobs.WIKI_LINT_JOB_TYPE]: ({ job, context, runtime }) =>
    runWikiLintJob({ job, wikiLintService: runtime.wikiLintService, context }),
  [jobs.COMPANY_DIRECTORY_CLASSIFICATION_JOB_TYPE]: ({ job, context, runtime }) =>
    runtime.companyDirectoryClassificationJobService.runJob({ job, context }),
  [jobs.COMPANY_PROFILE_REMEDIATION_JOB_TYPE]: ({ job, context, runtime }) =>
    runtime.companyProfileRemediationJobService.runJob({
      job, remediationService: runtime.companyProfileRemediationService, context
    }),
  [jobs.INDUSTRY_RESEARCH_DRAFT_REAUDIT_JOB_TYPE]: ({ job, context, runtime, runIngestJobWithTimeout }) =>
    runIngestJobWithTimeout(job, context, runContext =>
      runtime.industryResearchDraftReauditService.runJob({ job, context: runContext }))
});

function isSupportedJob(job = {}) {
  return Boolean(job.payload) && Object.hasOwn(handlers, job.type);
}

function runWorkerJob(input) {
  const type = input.job.type;
  if (!Object.hasOwn(handlers, type)) throw new TypeError(`Unsupported worker job: ${type}`);
  return handlers[type](input);
}

function runIngestMaterials({ job, context, runtime, runIngestJobWithTimeout }) {
  return runIngestPipeline([
    createIngestPipelineStep(
      "refresh-us-company-radar-config",
      () => runtime.refreshRuntimeUsCompanyRadarConfig(),
      { skip: () => !runtime.isUsCompanyRadarPayload(job.payload) }
    ),
    createIngestPipelineStep(
      jobs.INGEST_MATERIALS_JOB_TYPE,
      (state) => runIngestJobWithTimeout(
        job,
        state,
        (runContext) => runtime.ingestService.ingestMaterials({
          ...job.payload,
          versionSource: job.payload.versionSource || "ingest_worker"
        }, runContext)
      )
    )
  ], context);
}

async function runBudgetedIndex(job, context, runtime, run) {
  context.signal?.throwIfAborted();
  const prepared = await runtime.indexModelBudgetContextService?.prepare(job, context);
  if (prepared?.ok !== true) {
    const error = Object.assign(new Error(prepared?.error || "索引持久化预算服务不可用"), {
      code: prepared?.code === "INDEX_MODEL_BUDGET_STORAGE_UNCONFIRMED"
        ? PERSISTENCE_UNCONFIRMED_CODE : prepared?.code || "INDEX_MODEL_BUDGET_UNAVAILABLE",
      causeCode: prepared?.causeCode, retryable: prepared?.retryable === true
    });
    if (isMaterialVectorIndexJob(job) && isRecoverableMaterialVectorBudgetError(error)) {
      await handleMaterialVectorIndexRecoveryDelay(job, context, runtime, error);
    }
    throw error;
  }
  if (context.checkpointData?.[RECOVERY_CHECKPOINT_KEY]?.status === "waiting") {
    await context.checkpoint?.({
      [RECOVERY_CHECKPOINT_KEY]: {
        ...context.checkpointData[RECOVERY_CHECKPOINT_KEY],
        status: "recovered",
        recoveredAt: typeof runtime.now === "function" ? runtime.now() : new Date().toISOString()
      }
    });
  }
  try {
    prepared.context.signal?.throwIfAborted();
    const result = await run(prepared.context);
    prepared.context.signal?.throwIfAborted();
    return result;
  } catch (caught) {
    const reason = prepared.context.signal?.reason;
    const error = reason?.code === PERSISTENCE_UNCONFIRMED_CODE ? reason : caught;
    if (isMaterialVectorIndexJob(job) && isRecoverableMaterialVectorBudgetError(error)) {
      await handleMaterialVectorIndexRecoveryDelay(job, context, runtime, normalizeMaterialVectorBudgetError(error));
    }
    throw error;
  }
}

async function handleMaterialVectorIndexRecoveryDelay(job, context, runtime, error) {
  const recovery = planMaterialVectorIndexRecovery({ job, error, now: runtime.now });
  await context.checkpoint?.({ [RECOVERY_CHECKPOINT_KEY]: recovery });
  context.reportProgress?.({
    stage: "vector-index-recovery",
    stageIndex: 1,
    status: recovery.status === "exhausted" ? "failed" : "queued",
    message: recovery.status === "exhausted"
      ? "向量索引准备仍未就绪，自动重试预算已耗尽。"
      : `向量索引准备尚未就绪，将在 ${recovery.nextRetryAt} 后自动重试。`,
    detail: recovery.reason
  });
  await Promise.resolve(runtime.appendAuditEvent?.(
    recovery.status === "exhausted"
      ? "postgres.vector_index.owner_retry_exhausted"
      : "postgres.vector_index.owner_retry_scheduled",
    { actor: "资料向量索引", jobId: job.id, ...recovery }
  )).catch(() => {});
  if (recovery.status !== "exhausted") return;
  const saved = await recordMaterialVectorIndexPreparationFailure({
    job,
    context,
    error,
    readSourceById: (sourceId) => runtime.postgresWikiStore?.readSourceById?.(sourceId),
    writeSourceVectorIndexState: (...args) => runtime.postgresWikiStore?.writeSourceVectorIndexState?.(...args),
    appendAuditEvent: runtime.appendAuditEvent,
    now: runtime.now
  });
  if (saved?.ok !== true) {
    throw Object.assign(new Error(saved?.error || "索引失败状态写入未确认"), {
      code: saved?.code || "INDEX_STATE_WRITE_UNCONFIRMED"
    });
  }
}

function isRecoverableMaterialVectorBudgetError(error) {
  return error?.code === IDENTITY_REQUIRED_CODE
    || error?.code === PERSISTENCE_UNCONFIRMED_CODE
    || String(error?.message || error || "").includes("Index model budget persistence unconfirmed");
}

function normalizeMaterialVectorBudgetError(error) {
  if (error?.code) return error;
  return Object.assign(error instanceof Error ? error : new Error(String(error || "")), {
    code: PERSISTENCE_UNCONFIRMED_CODE,
    retryable: true
  });
}

async function runBudgetedPersonEnrichment(job, context, runtime, run) {
  context.signal?.throwIfAborted();
  if (typeof runtime.radarModelBudgetContextService?.preparePersonEnrichment !== "function") return run(context);
  const prepared = await runtime.radarModelBudgetContextService.preparePersonEnrichment({
    ...job,
    payload: { ...(job.payload || {}), entryId: job.payload?.companyId || "" }
  }, context);
  if (prepared?.ok !== true) throw Object.assign(new Error(prepared?.error || "人物补全持久化预算服务不可用"), {
    code: prepared?.code || "RADAR_MODEL_BUDGET_UNAVAILABLE",
    retryable: prepared?.retryable === true
  });
  prepared.context.signal?.throwIfAborted();
  return run(prepared.context);
}

async function runMaterialVectorIndex(job, context, runtime) {
  context.reportProgress?.({
    stage: "vector-index",
    stageIndex: 1,
    status: "running",
    message: `正在后台写入向量索引：${job.payload?.companyName || job.payload?.sourceId || ""}`,
    detail: job.payload?.archivePath || ""
  });
  const result = await runtime.runMaterialVectorIndexJob({
    job,
    context,
    materialVectorIndexer: runtime.materialVectorIndexer,
    readSourceById: (sourceId) => runtime.postgresWikiStore?.readSourceById?.(sourceId),
    writeSourceVectorIndexState: (...args) => runtime.postgresWikiStore?.writeSourceVectorIndexState?.(...args),
    appendAuditEvent: runtime.appendAuditEvent,
    now: runtime.now
  });
  context.reportProgress?.({
    stage: "vector-index",
    stageIndex: 2,
    status: result.ok ? "success" : "failed",
    message: result.ok ? "向量索引已完成。" : "向量索引未完成。",
    detail: result.vectorIndex?.error || `文档：${result.vectorIndex?.documents || 0}；切块：${result.vectorIndex?.chunks || 0}`
  });
  return result;
}

function isPersonCeoEnrichmentJob(job = {}) {
  return [jobs.PERSON_CEO_ENRICHMENT_JOB_TYPE, jobs.PERSON_ENRICHMENT_JOB_TYPE].includes(String(job.type || ""));
}

function isMeetingPrepJob(job = {}) {
  return String(job.type || "") === jobs.MEETING_PREP_JOB_TYPE;
}

function isMeetingSumJob(job = {}) {
  return String(job.type || "") === jobs.MEETING_SUM_JOB_TYPE;
}

function isMaterialVectorIndexJob(job = {}) {
  return String(job.type || "") === jobs.VECTOR_INDEX_JOB_TYPE;
}

function isWikiLintJob(job = {}) {
  return String(job.type || "") === jobs.WIKI_LINT_JOB_TYPE;
}

function isWikiLintResearchJob(job = {}) {
  return String(job.type || "") === jobs.WIKI_LINT_RESEARCH_JOB_TYPE;
}

function isEntrySearchIndexJob(job = {}) {
  return String(job.type || "") === jobs.ENTRY_SEARCH_INDEX_JOB_TYPE;
}

function isEntryPublicationEffectsJob(job = {}) {
  return String(job.type || "") === jobs.ENTRY_PUBLICATION_EFFECTS_JOB_TYPE;
}

function isSourceVectorCleanupJob(job = {}) {
  return String(job.type || "") === jobs.SOURCE_VECTOR_CLEANUP_JOB_TYPE;
}

function isIndustryResearchDraftReauditJob(job = {}) {
  return String(job.type || "") === jobs.INDUSTRY_RESEARCH_DRAFT_REAUDIT_JOB_TYPE;
}

function isWebCorpusFrontierJob(job = {}) {
  return String(job.type || "") === jobs.WEB_CORPUS_FRONTIER_JOB_TYPE;
}

function isKnowledgeGapResearchJob(job = {}) {
  return String(job.type || "") === jobs.KNOWLEDGE_GAP_RESEARCH_JOB_TYPE;
}

function isIndustryIngestJob(job = {}) {
  return (job.type === jobs.INGEST_MATERIALS_JOB_TYPE && String(job.payload?.entryType || "") === "行业")
    || isIndustryResearchDraftReauditJob(job);
}

module.exports = {
  isCompanyDirectoryClassificationJob,
  isCompanyCeoRecoveryJob,
  isCompanyCeoRecoveryJobDeferred,
  isCompanyProfileRemediationJob,
  isEntrySearchIndexJob,
  isEntryPublicationEffectsJob,
  isIndustryIngestJob,
  isIndustryResearchDraftReauditJob,
  isKnowledgeGapResearchJob,
  isMaterialVectorIndexJob,
  isMeetingPrepJob,
  isMeetingSumJob,
  isPersonCeoEnrichmentJob,
  isServerOwnedRunningFeishuJob,
  isSourceVectorCleanupJob,
  isSupportedJob,
  isWebCorpusFrontierJob,
  isWikiLintJob,
  isWikiLintResearchJob,
  resolveWorkerJobPriority,
  runWorkerJob
};
