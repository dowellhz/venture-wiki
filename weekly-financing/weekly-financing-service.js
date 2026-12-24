"use strict";
const { createPostgresWeeklyFinancingInputReader } = require("./weekly-financing-input-reader.js");

const { createNodeFileStorage } = require("../shared/node-file-storage.js");
const { resultOk, resultFail, resultFromBoolean } = require("../shared/result.js");
const { renderWeeklyDigestPdf } = require("./weekly-financing-pdf-renderer.js");
const { createWeeklyFinancingSubscriptionService } = require("./subscription-service.js");
const { createWeeklyFinancingSubscriptionStoreAdapter } = require("./subscription-store-adapter.js");
const { createWeeklyFinancingEmailDeliveryService } = require("./weekly-financing-email-delivery-service.js");
const { createWeeklyFinancingResearchService } = require("./weekly-financing-research-service.js");
const { createWeeklyFinancingResearchRunner } = require("./weekly-financing-research-runner.js");
const { createWeeklyFinancingEmailSender } = require("./email-sender.js");
const { createWeeklyFinancingStateAdapter } = require("../storage/local/weekly-financing-state-adapter.js");
const { normalizeWeeklyDigestRegion } = require("./weekly-financing-region.js");
const { createWeeklyDigestGenerator } = require("./weekly-financing-digest-generator.js");
const { parseFinancingAmountCny } = require("./currency-parser.js");
const {
  createIndustryResearchSnapshotService
} = require("../financing-analysis/public.js");
const {
  countDigestEvents,
  digestPaths,
  emailStateFromResult,
  hasHardFailure,
  researchStateFromResult,
  resolveWindow,
  writeDigest
} = require("./weekly-financing-service-utils.js");

function createWeeklyFinancingService({
  storage = createNodeFileStorage(),
  rootDir = storage.resolve(__dirname, ".."),
  dataDir = storage.join(rootDir, "data", "weekly-financing"),
  postgresWikiStore = null,
  readState = async () => ({}),
  writeState = null,
  openDeepResearchClient = null,
  emailSender = createWeeklyFinancingEmailSender(),
  pdfRenderer = renderWeeklyDigestPdf,
  entryPdfRenderer = null,
  appendAuditEvent = async () => {},
  structuredJsonModelService = null,
  modelTextGenerationService = null,
  aiEventClassificationService = null,
  financingReportClassificationService = null,
  financingInvestmentThemeService = null,
  financingReportChartPlanService = null,
  industryResearchSnapshotService = null,
  weeklyFinancingPriorReportService = null,
  now = () => new Date().toISOString(),
  localStateAdapter = null,
  allowLocalStateFallback = true
} = {}) {
  const stateAdapter = allowLocalStateFallback
    ? (localStateAdapter || createWeeklyFinancingStateAdapter({ readState, writeState }))
    : createDisabledWeeklyFinancingStateAdapter();
  const subscriptionService = createWeeklyFinancingSubscriptionService({
    ...createWeeklyFinancingSubscriptionStoreAdapter({
      postgresWikiStore,
      readFallbackSubscriptions: () => stateAdapter.readSubscriptions(),
      writeFallbackSubscriptions: (subscriptions) => stateAdapter.writeSubscriptions(subscriptions)
    }),
    now
  });
  const emailDeliveryService = createWeeklyFinancingEmailDeliveryService({
    storage,
    emailSender,
    subscriptionService,
    pdfRenderer
  });
  const writeEntryPdfAttachment = createEntryPdfAttachmentWriter({ entryPdfRenderer, storage });
  const resolveDigestDir = createDigestDirResolver(storage, dataDir);
  const listDigestDirectories = (limit) => storage.listDirectories(dataDir, limit);
  const readWeeklyFinancingInput = createWeeklyFinancingInputReader({
    postgresWikiStore,
    stateAdapter,
    storage,
    rootDir
  });
  const resolvedIndustryResearchSnapshotService = industryResearchSnapshotService
    || createIndustryResearchSnapshotService({ normalizeAmount: parseFinancingAmountCny, now });
  const runResearch = createWeeklyResearchRunner({
    openDeepResearchClient,
    structuredJsonModelService,
    modelTextGenerationService,
    appendAuditEvent,
    storage,
    now
  });
  const generateDigest = createWeeklyDigestGenerator({
    aiEventClassificationService,
    appendAuditEvent,
    dataDir,
    emailDeliveryService,
    financingInvestmentThemeService,
    financingReportChartPlanService,
    financingReportClassificationService,
    industryResearchSnapshotService: resolvedIndustryResearchSnapshotService,
    now,
    postgresWikiStore,
    readWeeklyFinancingInput,
    runResearch,
    storage,
    structuredJsonModelService,
    weeklyFinancingPriorReportService
  });

  async function getStatus({ limit = 20 } = {}) {
    const safeLimit = Math.max(1, Math.min(100, Number(limit || 20)));
    const directories = await listDigestDirectories(safeLimit);
    const digests = [];
    for (const dir of directories) {
      const storedDigest = await storage.readJson(storage.join(dir.path, "digest.json"), null);
      if (storedDigest) {
        const digest = normalizeWeeklyDigestRegion(storedDigest);
        const paths = digestPaths(dir.path, storage);
        const [researchTrace, researchCheckpoint] = await Promise.all([
          storage.readJson(paths.researchTrace, null),
          storage.readJson(paths.researchCheckpoint, null)
        ]);
        digests.push({
          id: digest.id || dir.name,
          from: digest.from || "",
          to: digest.to || "",
          title: digest.title || "",
          eventCount: countDigestEvents(digest),
          email: digest.email || {},
          research: digest.research || {},
          researchDiagnostics: buildResearchDiagnostics(researchTrace, researchCheckpoint),
          generatedAt: digest.generatedAt || "",
          outputDir: dir.path
        });
      }
    }
    const subscriptions = await subscriptionService.listSubscriptions();
    return resultOk({
      digests,
      dataDir,
      subscriptions,
      subscriptionCount: subscriptions.filter((item) => item.status === "active").length
    });
  }

  async function runResearchForDigest(options = {}) {
    return generateDigest({ ...options, runResearch: true });
  }

  async function sendExistingDigestEmail({ id = "", outputDir = "", entryId = "", test = false } = {}) {
    const dir = resolveDigestDir(id, outputDir);
    const paths = digestPaths(dir, storage);
    const storedDigest = await storage.readJson(paths.digest, null);
    const digest = storedDigest ? normalizeWeeklyDigestRegion(storedDigest) : null;
    if (!digest) return resultFail("Digest not found");
    const markdown = await storage.readText(paths.emailMarkdown, "");
    const summary = await emailDeliveryService.readOrRenderEmailSummary({ digest, paths });
    if (!(await writeEntryPdfAttachment(entryId, paths))) {
      const researchReport = String(digest.research?.status || "").startsWith("completed") && !digest.research?.error ? await storage.readText(paths.researchReport, "") : "";
      await emailDeliveryService.ensureDigestPdf({ digest, markdown: String(researchReport || "").trim() || markdown, paths, force: Boolean(String(researchReport || "").trim()) });
    }
    const result = await emailDeliveryService.sendDigestEmail({
      digest,
      markdown: summary.markdown || markdown,
      html: summary.html,
      outputDir: dir,
      test
    });
    const emailState = emailStateFromResult(result, digest, test);
    await writeDigest(paths.digest, digest, emailState, digest.research || { status: "draft" }, storage);
    return resultFromBoolean(!hasHardFailure(result), {
      digestId: digest.id || id,
      outputDir: dir,
      email: emailState,
      emailResult: result
    }, result.error || "Email send failed");
  }

  return { getStatus, generateDigest, runResearchForDigest, sendExistingDigestEmail, subscribeEmail: subscriptionService.subscribeEmail, unsubscribeEmail: subscriptionService.unsubscribeEmail, listEmailSubscriptions: subscriptionService.listSubscriptions, readWeeklyFinancingInput };
}

function createDisabledWeeklyFinancingStateAdapter() {
  const unavailable = () => {
    throw Object.assign(
      new Error("Weekly financing full-state fallback is disabled."),
      { code: "WEEKLY_FINANCING_STATE_FALLBACK_DISABLED", retryable: false }
    );
  };
  return {
    readSubscriptions: unavailable,
    writeSubscriptions: unavailable,
    readInput: unavailable
  };
}

function buildResearchDiagnostics(trace = null, checkpoint = null) {
  const latestRun = Array.isArray(trace?.runs) ? trace.runs.at(-1) : null;
  const odr = checkpoint?.openDeepResearch || {};
  return {
    traceAvailable: Boolean(latestRun),
    runId: latestRun?.id || "",
    startedAt: latestRun?.startedAt || "",
    completedAt: latestRun?.completedAt || "",
    stages: latestRun?.stages || [],
    checkpoint: {
      status: odr.status || "",
      threadId: odr.threadId || "",
      runId: odr.runId || "",
      progress: odr.progress || null,
      updatedAt: odr.updatedAt || ""
    }
  };
}

function createWeeklyFinancingInputReader({
  postgresWikiStore,
  stateAdapter,
  storage,
  rootDir
} = {}) {
  return async function readWeeklyFinancingInput(options = {}) {
    if (!options.noPostgres && postgresWikiStore?.isEnabled?.()) {
      try {
        if (postgresWikiStore.readEntriesByType && postgresWikiStore.readSourcesByIds) {
          return await createPostgresWeeklyFinancingInputReader({ store: postgresWikiStore }).read();
        }
        const [state, financingRadar, usCompanyRadar, usCompanies] = await Promise.all([
          readPostgresWeeklyClientState(postgresWikiStore),
          postgresWikiStore.readFinancingRadarState(),
          postgresWikiStore.readUsCompanyRadarState(),
          postgresWikiStore.readUsCompanyRecords()
        ]);
        const sourceIds = Array.from(new Set((state.entries || []).flatMap((entry) => Array.isArray(entry.sourceIds) ? entry.sourceIds : [])));
        const sources = sourceIds.length && postgresWikiStore.readSourcesByIds
          ? await postgresWikiStore.readSourcesByIds(sourceIds)
          : (state.sources || []);
        return {
          entries: state.entries || [],
          sources,
          financingRadar,
          usCompanyRadar,
          usCompanies
        };
      } catch (error) {
        if (!options.fallbackState && !options.stateFile) throw error;
      }
    }
    if (options.stateFile || options.fallbackState) {
      const state = await storage.readJson(storage.resolve(rootDir, options.stateFile || options.fallbackState), {});
      return normalizeWeeklyInputState(state);
    }
    return stateAdapter.readInput();
  };
}

function readPostgresWeeklyClientState(postgresWikiStore) {
  if (!postgresWikiStore?.readClientState) throw new Error("weekly financing client state reader unavailable");
  return postgresWikiStore.readClientState();
}

function createWeeklyResearchRunner({
  openDeepResearchClient,
  structuredJsonModelService,
  modelTextGenerationService,
  appendAuditEvent,
  storage,
  now
} = {}) {
  const researchService = createWeeklyFinancingResearchService({
    openDeepResearchClient,
    structuredJsonModelService,
    modelTextGenerationService,
    appendAuditEvent,
    now
  });
  const runner = createWeeklyFinancingResearchRunner({ researchService, storage, now });
  return async function runResearch(options = {}) {
    if (!openDeepResearchClient?.isEnabled?.() && options.digest?.variant !== "ai") {
      const skipped = resultFail("Open Deep Research 未配置：缺少 OPEN_DEEP_RESEARCH_API_URL", { status: "skipped", skipped: true });
      const paths = digestPaths(options.outputDir, storage);
      await storage.writeJson(paths.researchResult, skipped);
      return skipped;
    }
    return runner.run(options);
  };
}

function createEntryPdfAttachmentWriter({ entryPdfRenderer, storage }) {
  return async (entryId, paths) => {
    const targetId = String(entryId || "").trim();
    if (!targetId || typeof entryPdfRenderer !== "function") return false;
    const buffer = await entryPdfRenderer(targetId);
    if (!buffer?.length) return false;
    if (storage.writeBuffer) await storage.writeBuffer(paths.digestPdf, buffer);
    else await storage.writeText(paths.digestPdf, Buffer.from(buffer).toString("base64"));
    return true;
  };
}

function createDigestDirResolver(storage, dataDir) {
  return (id, explicitOutputDir) => {
    if (explicitOutputDir) return storage.resolve(explicitOutputDir);
    const safeId = String(id || "").trim();
    return storage.resolve(dataDir, safeId.replace(/^weekly_financing_/, ""));
  };
}

function normalizeWeeklyInputState(state = {}) {
  return {
    entries: state.entries || [],
    sources: state.sources || [],
    financingRadar: state.financingRadar || {},
    usCompanyRadar: state.usCompanyRadar || state.usCompaniesRadar || {},
    usCompanies: state.usCompanies || state.usCompanyEntries || []
  };
}

module.exports = { createWeeklyFinancingService, digestPaths, resolveWindow, researchStateFromResult, emailStateFromResult };
