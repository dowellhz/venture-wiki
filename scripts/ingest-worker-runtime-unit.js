"use strict";

const { createProductionRuntimeUnitCatalog } = require("../core/production-runtime-units.js");
const { createRuntimeUnitJobOwnership } = require("../core/runtime-unit-job-ownership.js");
const { composeApplicationModules } = require("../core/application-composition.js");
const {
  CONTENT_GENERATION_MODULE_CAPABILITIES,
  createContentGenerationModule
} = require("../ingest/module.js");
const {
  CONTENT_OPTIONAL_JOB_TYPES,
  DEFAULT_JOB_TYPES
} = require("../ingest/ingest-worker-job-scheduling-config.js");

const LEGACY_MODE = "legacy";
const SUPPORTED_SPLIT_UNITS = Object.freeze(["content-worker", "knowledge-maintenance-worker"]);

function resolveIngestWorkerRuntimeUnit({
  argv = [],
  configuredMode = "",
  entryPresentationEnabled = false,
  industryDocumentEnabled = false
} = {}) {
  const cliMode = (Array.isArray(argv) ? argv : [])
    .find((value) => String(value).startsWith("--runtime-unit="));
  const mode = String(cliMode ? cliMode.slice("--runtime-unit=".length) : configuredMode || LEGACY_MODE).trim();
  if (mode === LEGACY_MODE) return legacySelection();
  if (!SUPPORTED_SPLIT_UNITS.includes(mode)) {
    throw new Error(`Unsupported ingest worker runtime unit "${mode}"`);
  }
  const catalog = createProductionRuntimeUnitCatalog();
  const ownership = createRuntimeUnitJobOwnership({ catalog, runtimeUnitName: mode });
  const disabledOptionalJobs = new Set([
    ...(mode === "content-worker" && !entryPresentationEnabled
      ? CONTENT_OPTIONAL_JOB_TYPES.entryPresentation
      : []),
    ...(mode === "content-worker" && !industryDocumentEnabled
      ? CONTENT_OPTIONAL_JOB_TYPES.industryDocument
      : [])
  ]);
  const jobTypes = ownership.select(
    ownership.unit.jobTypes.filter((type) => !disabledOptionalJobs.has(type))
  );
  return Object.freeze({
    mode,
    jobTypes,
    capabilities: Object.freeze({
      entryPresentation: mode === "content-worker" && Boolean(entryPresentationEnabled),
      industryDocument: mode === "content-worker" && Boolean(industryDocumentEnabled)
    }),
    startsSearchServer: mode === "content-worker",
    schedulers: Object.freeze({
      factAudit: mode === "knowledge-maintenance-worker",
      remediation: mode === "knowledge-maintenance-worker",
      companyClassification: mode === "knowledge-maintenance-worker",
      materialVectorIndexRecovery: mode === "knowledge-maintenance-worker",
      industryDraftReaudit: mode === "content-worker",
      corpusFrontier: mode === "knowledge-maintenance-worker",
      webCorpusFrontier: mode === "knowledge-maintenance-worker"
    })
  });
}

function legacySelection() {
  return Object.freeze({
    mode: LEGACY_MODE,
    jobTypes: DEFAULT_JOB_TYPES,
    capabilities: Object.freeze({ entryPresentation: false, industryDocument: false }),
    startsSearchServer: true,
    schedulers: Object.freeze({
      factAudit: true,
      remediation: true,
      companyClassification: true,
      materialVectorIndexRecovery: true,
      industryDraftReaudit: true,
      corpusFrontier: true,
      webCorpusFrontier: true
    })
  });
}

function enabledSchedulers(selection, schedulers = {}) {
  return Object.entries(selection.schedulers)
    .filter(([, enabled]) => enabled)
    .map(([name]) => namedScheduler(name, schedulers[name]))
    .filter(Boolean);
}

function resolveIngestWorkerExecutionConfig({ selection, readValue = () => "" } = {}) {
  const mode = String(selection?.mode || LEGACY_MODE);
  const globalPollMs = readPositiveInt(readValue("INGEST_WORKER_POLL_MS"), 5000);
  const globalConcurrency = readPositiveInt(readValue("INGEST_WORKER_CONCURRENCY"), 1);
  if (mode === "content-worker") {
    return Object.freeze({
      pollMs: readPositiveInt(readValue("CONTENT_WORKER_POLL_MS"), globalPollMs),
      concurrency: readPositiveInt(readValue("CONTENT_WORKER_CONCURRENCY"), 1)
    });
  }
  if (mode === "knowledge-maintenance-worker") {
    return Object.freeze({
      pollMs: readPositiveInt(readValue("KNOWLEDGE_MAINTENANCE_JOB_WORKER_POLL_MS"), globalPollMs),
      concurrency: readPositiveInt(readValue("KNOWLEDGE_MAINTENANCE_JOB_WORKER_CONCURRENCY"), 1)
    });
  }
  return Object.freeze({ pollMs: globalPollMs, concurrency: globalConcurrency });
}

function readPositiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function namedScheduler(name, scheduler) {
  if (typeof scheduler?.runIfDue !== "function") return null;
  return Object.freeze({
    name: String(scheduler.name || name),
    runIfDue: scheduler.runIfDue.bind(scheduler)
  });
}

function createOwnedBatchIngestQueue({ selection, isEnabled, loadRuntime } = {}) {
  let moduleRuntime = null;
  let starting = null;
  async function startIfEnabled() {
    if (selection?.mode !== "content-worker" || isEnabled?.() !== true || moduleRuntime || starting) return false;
    starting = startModuleRuntime();
    try {
      moduleRuntime = await starting;
      return true;
    } finally {
      starting = null;
    }
  }
  async function stop() {
    if (starting) await starting.catch(() => {});
    const current = moduleRuntime;
    moduleRuntime = null;
    if (!current) return;
    try {
      await current.service.stopBatchWorker();
    } finally {
      await current.catalog.dispose();
    }
  }

  async function startModuleRuntime() {
    const runtime = await loadRuntime();
    const queue = runtime?.batchIngestQueue || null;
    const catalog = await composeApplicationModules({
      capabilities: { [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: queue },
      modules: [createContentGenerationModule()]
    });
    const service = catalog.getCapability(CONTENT_GENERATION_MODULE_CAPABILITIES.SERVICE);
    try {
      if (typeof service.startBatchWorker !== "function") {
        throw new Error("content worker batch ingest capability unavailable");
      }
      await service.startBatchWorker();
      return { catalog, service };
    } catch (error) {
      await catalog.dispose();
      throw error;
    }
  }
  return Object.freeze({ startIfEnabled, stop });
}

module.exports = {
  createOwnedBatchIngestQueue,
  enabledSchedulers,
  resolveIngestWorkerExecutionConfig,
  resolveIngestWorkerRuntimeUnit
};
