import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import cliOutput from "../shared/cli-output.js";
import { createFinancingRadarWorkerScheduler } from "./financing-radar-worker-scheduler.mjs";
const { writeStdout } = cliOutput;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

const { createFinancingPublicationMonitor } = require("../radar-company/financing-publication-monitor.js");
const { resultToError } = require("../shared/result.js");
const { createStateStore } = require("../storage/state/state-store.js");
const { createRadarReadonlyStateWriteGuard } = require("../storage/local/radar-readonly-state-write-guard.js");
const {
  createPostgresCnRadarRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const { createPostgresBackedStateAccess } = require("../storage/postgres/postgres-backed-state-access.js");
const { createJobResultStore } = require("../storage/jobs/job-result-store.js");
const {
  isWorkerPostgresFileSnapshotEnabled,
  snapshotStateFromPostgres
} = require("../storage/postgres/postgres-state-snapshot.js");
const {
  loadEnvFile,
  applyRuntimeEnvValues: refreshProcessEnv,
  getRuntimeEnvValue,
  ensureRuntimeEnvDefault,
  getModelConfig,
  getCrawlerConfig,
  getWebSearchConfig,
  getCrawlerRuntimeConfig,
  getRadarSourceSnapshotMaxBytes
} = require("../shared/runtime-config.js");
const { signalWithTimeout } = require("../storage/jobs/job-abort.js");
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const { createServerManualEvidenceRuntime } = require("../server/server-manual-evidence-runtime.js");
const { createManualEvidenceSourceRecoveryService } = require("../radar-company/manual-evidence-source-recovery-service.js");
const { createFinancingCandidateSourceStore } = require("../radar-company/financing-candidate-source-store.js");
const { createSourceRetentionScanCursorStore } = require("../radar-company/source-retention-scan-cursor-store.js");
const { createManualEvidenceRecoveryService } = require("../radar-company/manual-evidence-recovery-service.js");
const { createManualEvidenceUrlService } = require("../radar-company/manual-evidence-url-service.js");
const { createManualEvidenceAiEvaluator } = require("../radar-company/manual-evidence-ai-evaluator.js");
const { createServerRadarModelBudgetRuntime } = require("../server/server-radar-model-budget-runtime.js");
const { createFinancingCandidateNameCorrectionAiService } = require("../radar-company/financing-candidate-name-correction-ai-service.js");
const {
  createFinancingCandidateSemanticNormalizationAiService
} = require("../radar-company/financing-candidate-semantic-normalization-ai-service.js");
const {
  DISCOVERY_DEFAULTS,
  createFinancingCandidateDiscoveryService
} = require("../radar-company/financing-candidate-discovery-service.js");
const { createFinancingRadarCrawlerRuntime } = require("../radar-company/financing-radar-crawler-runtime.js");
const { createCnFinancingRadarSearchPortFromRuntime } = require("../crawler/cn-financing-radar-search-port.js");
const { createFinancingRadarWorkerConfigReader } = require("../radar-company/financing-radar-worker-config.js");
const { createFinancingAutoIngestRunner } = require("../radar-company/financing-auto-ingest-runner.js");
const { createFinancingRadarStateAccess } = require("../radar-company/financing-radar-state-access.js");
const { assertFinancingRadarWorkerStorage } = require("../radar-company/financing-radar-storage-capabilities.js");
const { createFinancingRadarRunner } = require("../radar-company/financing-radar-runner.js");
const { createInternalApiHeaders } = require("../radar-company/internal-api-headers.js");
const { createWorkerRunLock } = require("../radar-company/worker-run-lock.js");
const { createFinancingRadarScanCheckpointService } = require("../radar-company/financing-radar-scan-checkpoint-service.js");
const { createFinancingRadarScanDispatcher } = require("../radar-company/financing-radar-scan-dispatcher.js");
const { createFinancingRadarScanJobService } = require("../radar-company/financing-radar-scan-job-service.js");
const {
  currentDateKey,
  isRunAtDue,
  readEnvFile,
  readNonNegativeInt,
  readPositiveInt,
  resolveLatestFinancingRadarRunMs
} = require("../radar-company/worker-runtime.js");

const DATA_DIR = path.join(ROOT_DIR, "data");
const RADAR_SOURCE_DIR = path.join(DATA_DIR, "financing-radar-sources");
const RADAR_SOURCE_SCAN_CURSOR_FILE = path.join(DATA_DIR, "financing-radar-source-recovery-scan.json");
const STATE_FILE = path.join(DATA_DIR, "state.json");
const AUDIT_FILE = path.join(DATA_DIR, "audit-log.jsonl");
const RUN_LOCK_FILE = path.join(DATA_DIR, "financing-radar-worker.lock");
const AUTO_INGEST_LOCK_FILE = path.join(DATA_DIR, "financing-radar-auto-ingest.lock");
const ENV_FILE = path.join(ROOT_DIR, ".env");

const DEFAULT_POLL_MS = 60 * 1000;
const DEFAULT_MAINTENANCE_POLL_MS = 10 * 60 * 1000;
const START_DELAY_MS = readPositiveInt(getRuntimeEnvValue("FINANCING_RADAR_START_DELAY_MS"), 30 * 1000);
const MIN_PARSED_TEXT_LENGTH = DISCOVERY_DEFAULTS.minParsedTextLength;
const DEFAULT_SERVER_BASE_URL = `http://127.0.0.1:${getRuntimeEnvValue("PORT") || 1234}`;
const STALE_RUN_LOCK_MS = 2 * 60 * 60 * 1000;
const DEFAULT_MAX_SEARCH_QUERIES = DISCOVERY_DEFAULTS.maxSearchQueries;
const DEFAULT_MAX_CANDIDATE_PAGES = DISCOVERY_DEFAULTS.maxCandidatePages;
const DEFAULT_MAX_HYDRATED_PAGES = DISCOVERY_DEFAULTS.maxHydratedPages;
const DEFAULT_EXTRACTION_PAGE_CHARS = DISCOVERY_DEFAULTS.extractionPageChars;
const DEFAULT_EXTRACTION_TOTAL_CHARS = DISCOVERY_DEFAULTS.extractionTotalChars;
const DEFAULT_CANDIDATE_SOURCE_TEXT_CHARS = DISCOVERY_DEFAULTS.candidateSourceTextChars;
const DEFAULT_CANDIDATE_SOURCE_PREVIEW_CHARS = DISCOVERY_DEFAULTS.candidateSourcePreviewChars;
const RUN_ONCE = process.argv.includes("--once");
const PROCESS_STARTED_AT_MS = Date.now();

await loadEnvFile(ENV_FILE);
const RADAR_SOURCE_SNAPSHOT_MAX_BYTES = getRadarSourceSnapshotMaxBytes();
ensureRuntimeEnvDefault("POSTGRES_WIKI_POOL_MAX", getRuntimeEnvValue("FINANCING_RADAR_WORKER_POSTGRES_POOL_MAX") || "2");
ensureRuntimeEnvDefault("POSTGRES_POOL_CONNECTION_TIMEOUT_MS", getRuntimeEnvValue("FINANCING_RADAR_WORKER_POSTGRES_CONNECTION_TIMEOUT_MS") || "15000");
const RECYCLE_AFTER_PASSES = readNonNegativeInt(getRuntimeEnvValue("FINANCING_RADAR_WORKER_RECYCLE_AFTER_PASSES"), 30);
await mkdir(DATA_DIR, { recursive: true });

const {
  dataAccess: postgresWikiStore,
  webPageCorpusStore
} = createPostgresCnRadarRuntimeStorage({ appendAuditEvent: async (type, detail) => stateStore.appendAuditEvent(type, detail) });
assertFinancingRadarWorkerStorage(postgresWikiStore);
const stateStore = createStateStore({
  dataDir: DATA_DIR,
  stateFile: STATE_FILE,
  auditFile: AUDIT_FILE,
  id,
  prepareStateWrite: createRadarReadonlyStateWriteGuard({
    isPostgresEnabled: () => Boolean(postgresWikiStore.isEnabled?.())
  }),
  afterAudit: async (event) => postgresWikiStore.recordAuditEvent?.(event)
});
await stateStore.ensureDataDir();
await snapshotStateFromPostgres({
  stateStore,
  postgresWikiStore,
  appendAuditEvent: stateStore.appendAuditEvent,
  actor: "financing-radar-worker",
  enabled: isWorkerPostgresFileSnapshotEnabled({ getRuntimeEnvValue })
});
const stateAccess = createPostgresBackedStateAccess({
  stateStore,
  postgresWikiStore,
  appendAuditEvent: stateStore.appendAuditEvent,
  actor: "financing-radar-worker"
});
const jobResultStore = createJobResultStore({ dataDir: DATA_DIR });
const getCrawlerRuntime = createFinancingRadarCrawlerRuntime({
  rootDir: ROOT_DIR,
  stateStore,
  webPageCorpusStore,
  getRuntimeEnvValue,
  getCrawlerConfig,
  getWebSearchConfig,
  getModelConfig,
  getCrawlerRuntimeConfig,
  minParsedTextLength: MIN_PARSED_TEXT_LENGTH,
  defaults: {
    maxSearchQueries: DEFAULT_MAX_SEARCH_QUERIES,
    maxCandidatePages: DEFAULT_MAX_CANDIDATE_PAGES,
    maxHydratedPages: DEFAULT_MAX_HYDRATED_PAGES
  }
});
const structuredJsonModelService = createStructuredJsonModelService({
  readRuntimeEnv: getRuntimeEnvValue,
  getModelConfig,
  appendAuditEvent: stateStore.appendAuditEvent,
  signalWithTimeout
});
const financingCandidateSemanticNormalizationAiService = createFinancingCandidateSemanticNormalizationAiService({
  structuredModelService: structuredJsonModelService
});
const financingCandidateDiscoveryService = createFinancingCandidateDiscoveryService({
  deferSemanticNormalization: true,
  id,
  sourceDir: RADAR_SOURCE_DIR,
  sourceSnapshotMaxBytes: RADAR_SOURCE_SNAPSHOT_MAX_BYTES,
  appendAuditEvent: stateStore.appendAuditEvent,
  getCrawlerRuntime,
  isSemanticModelConfigured: () => true,
  callSemanticModel: async (candidate, config, context = {}) => {
    const result = await financingCandidateSemanticNormalizationAiService.normalizeCandidate(candidate, {
      ...context, timeoutMs: config.timeoutMs
    });
    if (!result.ok) throw resultToError(result);
    return result.value;
  }
});
const financingCandidateNameCorrectionAiService = createFinancingCandidateNameCorrectionAiService({
  structuredModelService: structuredJsonModelService
});
const radarStateAccess = createFinancingRadarStateAccess({
  postgresWikiStore,
  stateStore,
  stateAccess,
  appendAuditEvent: stateStore.appendAuditEvent,
  getRuntimeEnvValue,
  actor: "financing-radar-worker"
});
const workerConfigReader = createFinancingRadarWorkerConfigReader({
  getRuntimeEnvValue,
  defaults: {
    serverBaseUrl: DEFAULT_SERVER_BASE_URL,
    itjuziRssUrl: DISCOVERY_DEFAULTS.itjuziRssUrl,
    maxSearchQueries: DEFAULT_MAX_SEARCH_QUERIES,
    maxHydratedPages: DEFAULT_MAX_HYDRATED_PAGES,
    extractionPageChars: DEFAULT_EXTRACTION_PAGE_CHARS,
    extractionTotalChars: DEFAULT_EXTRACTION_TOTAL_CHARS,
    candidateSourceTextChars: DEFAULT_CANDIDATE_SOURCE_TEXT_CHARS,
    candidateSourcePreviewChars: DEFAULT_CANDIDATE_SOURCE_PREVIEW_CHARS
  }
});
const internalApiHeaders = createInternalApiHeaders({
  dataDir: DATA_DIR,
  getRuntimeEnvValue
});
const autoIngestLease = createWorkerRunLock({
  lockFile: AUTO_INGEST_LOCK_FILE,
  staleMs: STALE_RUN_LOCK_MS,
  appendAuditEvent: stateStore.appendAuditEvent,
  log
});
const financingAutoIngestRunner = createFinancingAutoIngestRunner({
  searchPort: createCnFinancingRadarSearchPortFromRuntime({ getCrawlerRuntime }),
  isStopping: () => schedulerState.stopping,
  id,
  dataDir: DATA_DIR,
  sourceDir: RADAR_SOURCE_DIR,
  sourceSnapshotMaxBytes: RADAR_SOURCE_SNAPSHOT_MAX_BYTES,
  stateStore,
  postgresWikiStore,
  jobResultStore,
  readReconciledState: radarStateAccess.readReconciledState,
  writeRadarState: radarStateAccess.writeRadarState,
  internalApiHeaders,
  getRuntimeEnvValue,
  getCrawlerRuntime,
  findEntryById: radarStateAccess.findEntryById,
  readDraftById: radarStateAccess.readDraftById,
  readLatestCompanyDraftByTitle: radarStateAccess.readLatestCompanyDraftByTitle,
  readSourcesByIds: radarStateAccess.readSourcesByIds,
  writeDraftRecord: radarStateAccess.writeDraftRecord,
  correctFinancingCandidateName: financingCandidateNameCorrectionAiService.correctCandidateName,
  normalizeFinancingCandidateSemantics: financingCandidateDiscoveryService.normalizePendingCandidateSemantics,
  modelBudgetContextService: createServerRadarModelBudgetRuntime(postgresWikiStore),
  autoIngestLease,
  log,
  processStartedAtMs: PROCESS_STARTED_AT_MS
});
const runLock = createWorkerRunLock({
  lockFile: RUN_LOCK_FILE,
  staleMs: STALE_RUN_LOCK_MS,
  appendAuditEvent: stateStore.appendAuditEvent,
  log
});
const radarRunner = createFinancingRadarRunner({
  id,
  runLock,
  candidateDiscoveryService: financingCandidateDiscoveryService,
  autoIngestRunner: financingAutoIngestRunner,
  radarStateAccess,
  stateStore,
  log,
  isStopping: () => schedulerState.stopping,
  onCompletedPass: (reason) => scheduler.markCompletedPass(reason)
});
const schedulerState = { stopping: false };
const scanJobService = createFinancingRadarScanJobService({ jobStore: postgresWikiStore, id });
const scanDispatcher = createFinancingRadarScanDispatcher({
  scanJobs: scanJobService, runner: radarRunner,
  getCrawlerRuntime,
  checkpoints: createFinancingRadarScanCheckpointService({ store: postgresWikiStore }),
  prepareBudget: createServerRadarModelBudgetRuntime(postgresWikiStore).prepareScan,
  readConfig: async () => {
    const env = await readEnvFile(ENV_FILE);
    refreshProcessEnv(env);
    return { ...workerConfigReader.read(env), enabled: true };
  }
});
const manualEvidenceUrlService = createManualEvidenceUrlService({
  sourceDir: RADAR_SOURCE_DIR,
  sourceSnapshotMaxBytes: RADAR_SOURCE_SNAPSHOT_MAX_BYTES,
  crawlerService: { fetchPublicPage: async (url, options) => {
    const runtime = await getCrawlerRuntime();
    return runtime.crawlerService.fetchPublicPage(url, options);
  } },
  evidenceEvaluator: createManualEvidenceAiEvaluator({ getModelConfig, appendAuditEvent: stateStore.appendAuditEvent })
});
const manualEvidenceRecovery = createManualEvidenceRecoveryService({
  sourceRecovery: createManualEvidenceSourceRecoveryService({ store: postgresWikiStore,
    sourceStore: createFinancingCandidateSourceStore({
      sourceDir: RADAR_SOURCE_DIR,
      maxSnapshotBytes: RADAR_SOURCE_SNAPSHOT_MAX_BYTES,
      scanCursorStore: createSourceRetentionScanCursorStore({ cursorPath: RADAR_SOURCE_SCAN_CURSOR_FILE })
    }) }),
  store: postgresWikiStore,
  workService: createServerManualEvidenceRuntime(postgresWikiStore),
  reevaluate: manualEvidenceUrlService.reevaluateCandidateEvidence,
  supplement: manualEvidenceUrlService.supplementCandidateEvidence
});
const scheduler = createFinancingRadarWorkerScheduler({
  observePublications: createFinancingPublicationMonitor({ store: postgresWikiStore, appendAuditEvent: stateStore.appendAuditEvent }),
  consumeManualEvidence: config => manualEvidenceRecovery.consumePending(config),
  stopManualEvidence: () => manualEvidenceRecovery.stop(),
  assertStorageReady: () => assertFinancingRadarWorkerStorage(postgresWikiStore),
  envFile: ENV_FILE,
  financingAutoIngestRunner,
  getRuntimeEnvValue,
  log,
  radarRunner: scanDispatcher,
  consumeManualScanJob: () => scanDispatcher.consumePending(),
  readEnvFile,
  readPersistedLatestRunMs,
  readPositiveInt,
  readNonNegativeInt,
  refreshProcessEnv,
  workerConfigReader,
  stateStore,
  currentDateKey,
  isRunAtDue,
  defaultPollMs: DEFAULT_POLL_MS,
  defaultMaintenancePollMs: DEFAULT_MAINTENANCE_POLL_MS,
  startDelayMs: START_DELAY_MS,
  recycleAfterPasses: RECYCLE_AFTER_PASSES,
  processExit: (code) => process.exit(code),
  clearIntervalFn: clearInterval,
  setIntervalFn: setInterval,
  setTimeoutFn: setTimeout
});

process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());

if (RUN_ONCE) {
  scheduler.runManualOnce().then(() => stop(0)).catch((error) => {
    scheduler.reportFailure(error);
    stop(1);
  });
} else {
  scheduler.schedule();
  log("started");
}

function stop(exitCode = 0) {
  schedulerState.stopping = true;
  scheduler.stop(exitCode);
}

async function readPersistedLatestRunMs() {
  assertFinancingRadarWorkerStorage(postgresWikiStore);
  return resolveLatestFinancingRadarRunMs(await postgresWikiStore.readFinancingRadarState());
}

function log(message) {
  writeStdout(`[financing-radar-worker] ${new Date().toISOString()} ${message}`);
}

function id(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
