#!/usr/bin/env node
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import runtimeConfig from "../shared/runtime-config.js";
import cliOutput from "../shared/cli-output.js";
import {
  cleanupJobResultOrphans,
  readJobResultOrphanPreview
} from "./wiki-job-result-orphan-cleanup.mjs";
import {
  cleanupAudit,
  readAuditCleanupPreview
} from "./wiki-job-audit-cleanup.mjs";
import {
  cleanupVectorIndex,
  parseArgs,
  readNonNegativeInt,
  readPositiveNumber,
  readVectorCleanupPreview,
  summarizeOptions
} from "./cleanup-wiki-jobs-helpers.mjs";
const { loadEnvFile, getRuntimeEnvValue, getFinancingRadarModelBudgetRetentionConfig,
  getTaskArtifactRetentionConfig, getContentObjectRetentionConfig,
  getManualEvidenceSourceRetryRetentionConfig } = runtimeConfig;
const { writeJson, writeStderr } = cliOutput;
const require = createRequire(import.meta.url);
const {
  createPostgresJobCleanupRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const { createJobManager } = require("../storage/jobs/job-manager.js");
const { createJobResultStore } = require("../storage/jobs/job-result-store.js");
const { createFinancingArtifactRetentionMaintenance } = require("../radar-company/financing-artifact-retention-maintenance.js");
const { createFinancingBudgetRetentionMaintenance } = require("../radar-company/financing-budget-retention-maintenance.js");
const { collectFinancingSourceReferences } = require("../radar-company/financing-source-reference-service.js");
const {
  createFinancingExecutionReceiptRetentionMaintenance
} = require("../radar-company/financing-execution-receipt-retention-maintenance.js");
const {
  createManualEvidenceSourceRetryRetentionMaintenance
} = require("../radar-company/manual-evidence-source-retry-retention-maintenance.js");
const {
  createContentObjectRetentionFileStore
} = require("../storage/content/content-object-retention-file-store.js");
const {
  createContentObjectRetentionService
} = require("../storage/content/content-object-retention-service.js");
const {
  createFinancingSourceRetentionFileStore
} = require("../storage/content/financing-source-retention-file-store.js");
const {
  createFinancingSourceAcknowledgementRetentionService
} = require("../storage/content/financing-source-ack-retention-service.js");
export { parseArgs } from "./cleanup-wiki-jobs-helpers.mjs";
export async function runWikiJobsCleanup(options = {}) {
  const radarBudgetRetentionConfig = options.radarBudgetRetentionConfig || getFinancingRadarModelBudgetRetentionConfig();
  const runtimeStorage = options.runtimeStorage || (!options.store && !options.dataAccess
    ? createPostgresJobCleanupRuntimeStorage({ appendAuditEvent: async () => {} })
    : {});
  const normalized = {
    dryRun: Boolean(options.dryRun),
    maxAgeDays: readPositiveNumber(options.maxAgeDays, 30),
    maxCompleted: readNonNegativeInt(options.maxCompleted, 500),
    staleRunningMinutes: readPositiveNumber(options.staleRunningMinutes, 120),
    heavyResultMaxCompleted: readNonNegativeInt(options.heavyResultMaxCompleted, 3),
    heavyResultMaxAgeHours: readPositiveNumber(options.heavyResultMaxAgeHours, 24),
    orphanResultMaxAgeHours: readPositiveNumber(options.orphanResultMaxAgeHours, 24),
    auditMaxAgeDays: readPositiveNumber(options.auditMaxAgeDays, 30),
    auditMaxEvents: readNonNegativeInt(options.auditMaxEvents, 50000),
    vectorInternetMaxAgeDays: readPositiveNumber(options.vectorInternetMaxAgeDays, 30),
    radarCandidateMaxAgeDays: readPositiveNumber(options.radarCandidateMaxAgeDays, 180),
    radarMaxRuns: readNonNegativeInt(options.radarMaxRuns, 50),
    nowMs: Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now(),
    store: options.dataAccess || options.store || runtimeStorage.dataAccess,
    jobResultStore: options.jobResultStore || null,
    jobManager: options.jobManager || null,
    dataDir: String(options.dataDir || getRuntimeEnvValue("WIKI_DATA_DIR") || defaultDataDir()).trim(),
    auditFile: String(options.auditFile || getRuntimeEnvValue("WIKI_AUDIT_FILE") || "").trim()
  };
  if (!normalized.auditFile) normalized.auditFile = path.join(normalized.dataDir, "audit-log.jsonl");
  const store = normalized.store;
  if (!store.isEnabled?.()) {
    return { ok: true, skipped: true, reason: "DATABASE_URL is not configured" };
  }
  await store.ensureSchema?.();
  const cleanupStore = options.cleanupStore || runtimeStorage.cleanupStore;
  const radarCleanupStore = options.radarCleanupStore || runtimeStorage.radarCleanupStore;
  const operationalCleanupStore = options.operationalCleanupStore || runtimeStorage.operationalCleanupStore;
  if (!cleanupStore || !radarCleanupStore || !operationalCleanupStore) {
    throw new Error("Job cleanup repositories are required");
  }
  const radarBudgetRetention = createFinancingBudgetRetentionMaintenance({ store,
    config: radarBudgetRetentionConfig });
  const sourceRetryRetention = createManualEvidenceSourceRetryRetentionMaintenance({ store,
    config: options.sourceRetryRetentionConfig || getManualEvidenceSourceRetryRetentionConfig() });
  const artifactRetention = createFinancingArtifactRetentionMaintenance({ store,
    config: options.taskArtifactRetentionConfig || getTaskArtifactRetentionConfig() });
  const executionReceiptRetention = createFinancingExecutionReceiptRetentionMaintenance({ store,
    config: options.taskArtifactRetentionConfig || getTaskArtifactRetentionConfig() });
  const contentObjectRetention = options.contentObjectRetentionService
    || createDefaultContentObjectRetention({
      referenceStore: options.contentObjectReferenceStore || runtimeStorage.contentObjectReferenceStore,
      dataDir: normalized.dataDir,
      stateFile: options.stateFile, config: options.contentObjectRetentionConfig });
  const financingSourceRetention = options.financingSourceRetentionService
    || createDefaultFinancingSourceRetention({
      referenceStore: options.financingSourceReferenceStore || runtimeStorage.financingSourceReferenceStore,
      dataDir: normalized.dataDir,
      stateFile: options.stateFile, config: options.contentObjectRetentionConfig });
  const financingSourceAcknowledgements = options.financingSourceAcknowledgementRetentionService
    || createFinancingSourceAcknowledgementRetentionService({
      fileStore: createFinancingSourceRetentionFileStore({ dataDir: normalized.dataDir }),
      config: options.contentObjectRetentionConfig || getContentObjectRetentionConfig(),
      now: () => normalized.nowMs
    });
  const cleanupOptions = {
    maxAgeMs: normalized.maxAgeDays * 24 * 60 * 60 * 1000,
    maxCompleted: normalized.maxCompleted,
    staleRunningMs: normalized.staleRunningMinutes * 60 * 1000,
    heavyResultMaxCompleted: normalized.heavyResultMaxCompleted,
    heavyResultMaxAgeMs: normalized.heavyResultMaxAgeHours * 60 * 60 * 1000,
    orphanResultMaxAgeMs: normalized.orphanResultMaxAgeHours * 60 * 60 * 1000,
    dataDir: normalized.dataDir,
    nowMs: normalized.nowMs
  };
  const auditOptions = {
    maxAgeMs: normalized.auditMaxAgeDays * 24 * 60 * 60 * 1000,
    maxEvents: normalized.auditMaxEvents,
    nowMs: normalized.nowMs,
    auditFile: normalized.auditFile
  };
  const vectorOptions = {
    internetMaxAgeMs: normalized.vectorInternetMaxAgeDays * 24 * 60 * 60 * 1000,
    nowMs: normalized.nowMs
  };
  const radarOptions = {
    candidateMaxAgeMs: normalized.radarCandidateMaxAgeDays * 24 * 60 * 60 * 1000,
    maxRuns: normalized.radarMaxRuns,
    nowMs: normalized.nowMs
  };
  try {
    const preview = {
      radarBudgets: await radarBudgetRetention.preview(),
      sourceRetryLedgers: await sourceRetryRetention.preview(),
      taskArtifacts: await artifactRetention.preview(),
      executionReceipts: await executionReceiptRetention.preview(),
      contentObjects: await contentObjectRetention.preview(),
      financingSources: await financingSourceRetention.preview(),
      financingSourceAcknowledgements: await financingSourceAcknowledgements.preview(),
      jobs: await readCleanupPreview(cleanupStore, operationalCleanupStore, cleanupOptions),
      audit: await readAuditCleanupPreview(operationalCleanupStore, auditOptions),
      vector: await readVectorCleanupPreview(operationalCleanupStore, vectorOptions),
      radar: await radarCleanupStore.readCleanupPreview(radarOptions)
    };
    if (normalized.dryRun) {
      return {
        ok: true,
        dryRun: true,
        options: summarizeOptions(normalized),
        preview
      };
    }
    const manager = normalized.jobManager || createCleanupJobManager({
      store,
      jobResultStore: normalized.jobResultStore || createJobResultStore({ dataDir: normalized.dataDir })
    });
    const jobResultStore = normalized.jobResultStore || createJobResultStore({ dataDir: normalized.dataDir });
    const cleanup = await manager.cleanupPersistedJobs(cleanupOptions);
    const heavyResults = await cleanupHeavyJobResults(cleanupStore, jobResultStore, cleanupOptions);
    const orphanResults = await cleanupJobResultOrphans(operationalCleanupStore, {
      dataDir: normalized.dataDir,
      maxAgeMs: cleanupOptions.orphanResultMaxAgeMs,
      nowMs: normalized.nowMs
    });
    const auditCleanup = await cleanupAudit(operationalCleanupStore, auditOptions);
    const vectorCleanup = await cleanupVectorIndex(operationalCleanupStore, vectorOptions);
    const radarCleanup = await radarCleanupStore.cleanup(radarOptions);
    const radarBudgets = await radarBudgetRetention.cleanup();
    const sourceRetryLedgers = await sourceRetryRetention.cleanup();
    const pipelineCheckpoints = await store.cleanupPipelineCheckpoints?.({ limit: 100 });
    const taskArtifacts = await artifactRetention.cleanup();
    const executionReceipts = await executionReceiptRetention.cleanup();
    const contentObjects = await contentObjectRetention.cleanup();
    const financingSourceAcknowledgementCleanup = await financingSourceAcknowledgements.cleanup();
    const financingSources = await financingSourceRetention.cleanup();
    return {
      ok: cleanup?.ok === true,
      dryRun: false,
      options: summarizeOptions(normalized),
      preview,
      cleanup: {
        removedJobs: Number(cleanup?.removedJobs || 0),
        staleJobs: Number(cleanup?.staleJobs || 0),
        deletedResultRefs: Array.isArray(cleanup?.deletedResultRefs) ? cleanup.deletedResultRefs : [],
        heavyResults,
        orphanResults,
        error: cleanup?.error || "",
        audit: auditCleanup,
        vector: vectorCleanup,
        radar: radarCleanup,
        radarBudgets,
        sourceRetryLedgers,
        taskArtifacts,
        executionReceipts,
        contentObjects,
        financingSourceAcknowledgements: financingSourceAcknowledgementCleanup,
        financingSources,
        ...(pipelineCheckpoints ? { pipelineCheckpoints } : {})
      }
    };
  } finally {
    if (!options.store && !options.dataAccess && !options.runtimeStorage) {
      await store.close?.().catch(() => {});
    }
  }
}

function createDefaultContentObjectRetention({ referenceStore, dataDir, stateFile, config }) {
  if (!referenceStore) throw new Error("Content object reference repository is required");
  const fallbackStateFile = String(stateFile || getRuntimeEnvValue("WIKI_STATE_FILE")
    || path.join(dataDir, "state.json")).trim();
  return createContentObjectRetentionService({
    referenceStore,
    fileStore: createContentObjectRetentionFileStore({ dataDir }),
    readFallbackState: () => readFallbackState(fallbackStateFile),
    config: config || getContentObjectRetentionConfig()
  });
}

function createDefaultFinancingSourceRetention({ referenceStore, dataDir, stateFile, config }) {
  if (!referenceStore) throw new Error("Financing source reference repository is required");
  const fallbackStateFile = String(stateFile || getRuntimeEnvValue("WIKI_STATE_FILE")
    || path.join(dataDir, "state.json")).trim();
  return createContentObjectRetentionService({
    referenceStore,
    fileStore: createFinancingSourceRetentionFileStore({ dataDir }),
    readFallbackState: () => readFallbackState(fallbackStateFile),
    collectFallbackReferences: collectFinancingSourceReferences,
    config: config || getContentObjectRetentionConfig()
  });
}

async function readFallbackState(filePath) {
  try { return JSON.parse(await readFile(filePath, "utf8")); }
  catch (error) {
    if (error?.code === "ENOENT") return null;
    throw Object.assign(new Error(`Cannot inspect fallback state references: ${error.message}`), {
      code: "CONTENT_OBJECT_FALLBACK_STATE_INVALID"
    });
  }
}
function createCleanupJobManager({ store, jobResultStore }) {
  return createJobManager({
    id: (prefix = "job") => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    appendAuditEvent: async () => {},
    jobStore: store,
    jobResultStore
  });
}
function defaultDataDir() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  return path.join(repoRoot, "data");
}
async function readCleanupPreview(cleanupStore, store, options) {
  const preview = await cleanupStore.readCleanupPreview(options);
  return {
    ...preview,
    heavyResults: await cleanupStore.readHeavyResultPreview(options),
    orphanResults: await readJobResultOrphanPreview(store, {
      dataDir: options.dataDir,
      maxAgeMs: options.orphanResultMaxAgeMs,
      nowMs: options.nowMs
    })
  };
}
async function cleanupHeavyJobResults(cleanupStore, jobResultStore, options) {
  const resultRefs = await cleanupStore.trimHeavyResults(options);
  const deletedResultRefs = [];
  for (const resultRef of resultRefs) {
    await jobResultStore.deleteResult(resultRef).then(() => {
      deletedResultRefs.push(resultRef);
    }).catch(() => {});
  }
  return {
    trimmedJobs: resultRefs.length,
    deletedResultRefs
  };
}
async function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  await loadEnvFile(path.join(repoRoot, ".env")).catch(() => {});
  const result = await runWikiJobsCleanup(parseArgs(process.argv.slice(2), process.env));
  writeJson(result);
  if (result.ok !== true) process.exitCode = 1;
}
const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exitCode = 1;
  });
}
