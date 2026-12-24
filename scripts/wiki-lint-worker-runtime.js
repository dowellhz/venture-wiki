const { createWikiLintRemediationRoutingService } = require("../quality/wiki-lint-remediation-routing-service.js");
"use strict";
const { createWikiLintAuditRoutingService } = require("../quality/wiki-lint-audit-routing-service.js");

const path = require("node:path");
const { createRadarReadonlyStateWriteGuard } = require("../storage/local/radar-readonly-state-write-guard.js");

const { createWorkerIdleGate, createLockFileBusyReader } = require("../storage/jobs/worker-idle-gate.js");

function createWikiLintRuntimeFactory(options = {}) {
  const {
    rootDir,
    dataDir,
    stateFile,
    auditFile,
    minParsedTextLength,
    companySummarySectionMaxLength,
    remediationMaxPlans,
    getModelConfig,
    getCrawlerConfig,
    getCrawlerRuntimeConfig,
    getWebSearchConfig,
    getRuntimeEnvValue,
    readPositiveIntEnv,
    id,
    throwIfAborted,
    isAbortError,
    signalWithTimeout
  } = options;
  let runtimePromise = null;

  async function getWikiLintRuntime() {
    if (runtimePromise) return runtimePromise;
    runtimePromise = buildWikiLintRuntime();
    return runtimePromise;
  }

  async function buildWikiLintRuntime() {
    const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../text/text-cleaning.js");
    const { templates, INTAKE_RULES, COMPANY_SEARCH_INTENTS, investmentFieldTaxonomy } = require("../shared/shared-config.js");
    const { createStateStore } = require("../storage/state/state-store.js");
    const {
      createPostgresMaintenanceRuntimeStorage
    } = require("../storage/data-access/postgres-runtime-data-access.js");
    const { createPostgresBackedStateAccess } = require("../storage/postgres/postgres-backed-state-access.js");
    const {
      isWorkerPostgresFileSnapshotEnabled,
      snapshotStateFromPostgres
    } = require("../storage/postgres/postgres-state-snapshot.js");
    const { createWikiTextNormalizer } = require("../text/wiki-text-normalizer.js");
    const { createCrawlerPageRuntime } = require("../crawler/crawler-page-runtime.js");
    const { createCrawlerService } = require("../crawler/crawler-service.js");
    const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
    const { createCitationEvidenceService } = require("../quality/citation-evidence-service.js");
    const { createWikiLintAiReviewService } = require("../quality/wiki-lint-ai-review-service.js");
    const { createWikiLintResearchService } = require("../quality/wiki-lint-research-service.js");
    const { createWikiLintPatchGeneratorService } = require("../quality/wiki-lint-patch-generator-service.js");
    const { applyLintPatchToState } = require("../quality/wiki-lint-patch-applier.js");
    const { createWikiLintRemediationService } = require("../quality/wiki-lint-remediation-service.js");
    const { syncCompanyIntroSection } = require("../ingest/ingest-service.js");
    const { createWikiLintService, computeLintContentFingerprint } = require("../quality/wiki-lint-service.js");

    let baseContentFingerprint = "";
    const {
      batchIngestQueueStore: batchQueueStore,
      dataAccess: postgresWikiStore,
      webPageCorpusStore
    } = createPostgresMaintenanceRuntimeStorage({
      appendAuditEvent: async (type, detail) => stateStore.appendAuditEvent(type, detail)
    });
    const wikiLintIdleGate = createWorkerIdleGate({
      readJobs: async () => postgresWikiStore.isEnabled?.() && typeof postgresWikiStore.readRunnableJobs === "function"
        ? await postgresWikiStore.readRunnableJobs({ statuses: ["queued", "running"], limit: 200 })
        : ((await stateStore.readState()).jobs || []),
      readBatchQueueOverview: async () => postgresWikiStore.isEnabled?.() ? await batchQueueStore.getQueueOverview() : null,
      readBusySignals: createLockFileBusyReader([
        path.join(dataDir, "financing-radar-worker.lock"),
        path.join(dataDir, "financing-radar-auto-ingest.lock"),
        path.join(dataDir, "us-company-radar-worker.lock")
      ])
    });
    const stateStore = createStateStore({
      dataDir,
      stateFile,
      auditFile,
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
      actor: "wiki-lint-worker",
      enabled: isWorkerPostgresFileSnapshotEnabled({ getRuntimeEnvValue })
    });
    const stateAccess = createPostgresBackedStateAccess({
      stateStore,
      postgresWikiStore,
      appendAuditEvent: stateStore.appendAuditEvent,
      actor: "wiki-lint-worker"
    });

    const wikiTextNormalizer = createWikiTextNormalizer({
      templates,
      intakeRules: INTAKE_RULES,
      investmentFieldTaxonomy,
      companySummarySectionMaxLength,
      cleanPublicPageText,
      isWebsiteBoilerplateLine,
      stripExternalCitationNumbers
    });
    const citationEvidenceService = createCitationEvidenceService();
    const wikiLintAiReviewService = createWikiLintAiReviewService({ getModelConfig, appendAuditEvent: stateStore.appendAuditEvent });
    const structuredJsonModelService = createStructuredJsonModelService({
      readRuntimeEnv: getRuntimeEnvValue,
      getModelConfig,
      appendAuditEvent: stateStore.appendAuditEvent,
      signalWithTimeout
    });
    const pageRuntime = createCrawlerPageRuntime({
      rootDir,
      pythonPath: path.join(rootDir, ".venv/bin/python"),
      crawl4aiPythonPath: getRuntimeEnvValue("CRAWL4AI_PYTHON") || path.join(rootDir, ".venv-crawl4ai/bin/python"),
      cleanPublicPageText,
      minParsedTextLength,
      webPageCorpusStore,
      structuredJsonModelService,
      appendAuditEvent: stateStore.appendAuditEvent,
      cacheTtlMs: readPositiveIntEnv("WEB_PAGE_CACHE_TTL_MS", 24 * 60 * 60 * 1000),
      cacheMaxEntries: readPositiveIntEnv("WEB_PAGE_CACHE_MAX_ENTRIES", 200)
    });
    const crawlerService = createCrawlerService({
      crawlerRuntimeConfig: getCrawlerRuntimeConfig,
      companySearchIntents: COMPANY_SEARCH_INTENTS,
      minParsedTextLength,
      defaultSearchTimeoutMs: readPositiveIntEnv("CHROMIUM_SEARCH_TIMEOUT_MS", 12000),
      noEvidenceText: INTAKE_RULES.noEvidenceText,
      cleanPublicPageText,
      webContentExtractor: pageRuntime.webContentExtractor,
      webPageCacheService: pageRuntime.webPageCacheService,
      pageContentQualityService: pageRuntime.pageContentQualityService,
      pageContentAiAuditService: pageRuntime.pageContentAiAuditService,
      appendAuditEvent: stateStore.appendAuditEvent,
      getCrawlerConfig,
      getWebSearchConfig,
      searchLimits: {
        maxSearchQueries: readPositiveIntEnv("WIKI_LINT_REMEDIATION_MAX_QUERIES", readPositiveIntEnv("CRAWLER_MAX_SEARCH_QUERIES", 3)),
        maxCandidatePages: readPositiveIntEnv("WIKI_LINT_REMEDIATION_MAX_PAGES", readPositiveIntEnv("CRAWLER_MAX_CANDIDATE_PAGES", 5)),
        searchResultLimit: readPositiveIntEnv("CHROMIUM_SEARCH_MAX_RESULTS", 4)
      },
      throwIfAborted,
      isAbortError,
      signalWithTimeout
    });
    const wikiLintResearchService = createWikiLintResearchService({ crawlerService, appendAuditEvent: stateStore.appendAuditEvent });
    const wikiLintPatchGeneratorService = createWikiLintPatchGeneratorService({ getModelConfig, appendAuditEvent: stateStore.appendAuditEvent, signalWithTimeout });
    const wikiLintRemediationService = createWikiLintRemediationService({
      researchService: wikiLintResearchService,
      patchGeneratorService: wikiLintPatchGeneratorService,
      applyPatch: async (patch, context = {}) => applyLintPatchToState(context.state, patch, { now: () => new Date().toISOString(), requireInputBinding: true }),
      appendAuditEvent: stateStore.appendAuditEvent,
      id,
      maxPlans: remediationMaxPlans
    });

    async function readState() {
      const state = await stateAccess.readState();
      baseContentFingerprint = computeLintContentFingerprint(state);
      return state;
    }

    async function writeState(nextState) {
      const latest = await stateAccess.readState();
      const latestFingerprint = computeLintContentFingerprint(latest);
      if (latestFingerprint !== baseContentFingerprint) {
        await stateStore.appendAuditEvent("wiki.lint.worker.skip_write", {
          actor: "Wiki 健康清洗后台",
          reason: "state-changed-during-lint",
          baseContentFingerprint,
          latestContentFingerprint: latestFingerprint
        });
        throw new Error("State changed during wiki lint; skip this worker write and retry next cycle.");
      }
      return stateAccess.writeState({
        ...latest,
        entries: nextState.entries,
        sources: nextState.sources,
        lintConfig: latest.lintConfig || nextState.lintConfig,
        lintHealth: nextState.lintHealth,
        lintFindings: nextState.lintFindings,
        lintExecutions: nextState.lintExecutions,
        lintRuns: nextState.lintRuns
      });
    }

    return {
      stateStore,
      wikiLintIdleGate,
      wikiLintService: createWikiLintService({
        readState: postgresWikiStore.isEnabled?.() ? null : readState,
        writeState: postgresWikiStore.isEnabled?.() ? null : writeState,
        readLintScanState: postgresWikiStore.readLintScanState,
        readLintApplyState: postgresWikiStore.readLintState,
        readLintConfig: async () => (await postgresWikiStore.readLintState()).lintConfig || {},
        writeLintConfig: async (lintConfig) => {
          const lintState = await postgresWikiStore.readLintState();
          return postgresWikiStore.writeLintState({ ...lintState, lintConfig });
        },
        writeLintState: postgresWikiStore.writeLintState,
        commitLintRepairTargets: postgresWikiStore.commitLintRepairTargets,
        requireTargetedRunPersistence: Boolean(postgresWikiStore.isEnabled?.()),
        appendAuditEvent: stateStore.appendAuditEvent,
        cleanPublicPageText,
        citationEvidenceService,
        aiReviewService: createWikiLintAuditRoutingService({ store: postgresWikiStore, directReview: wikiLintAiReviewService }),
        remediationService: createWikiLintRemediationRoutingService({ store: postgresWikiStore, directService: wikiLintRemediationService, maxPlans: remediationMaxPlans }),
        normalizer: wikiTextNormalizer,
        syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, wikiTextNormalizer),
        id,
        minParsedTextLength
      })
    };
  }

  return getWikiLintRuntime;
}

module.exports = {
  createWikiLintRuntimeFactory
};
