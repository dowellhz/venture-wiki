#!/usr/bin/env node
"use strict";

const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const path = require("node:path");
const { loadEnvFile, getModelConfig, getUsCompanyRadarCrawlerConfig, getCrawlerRuntimeConfig, getRuntimeEnvValue } = require("../shared/runtime-config.js");
const { cleanPublicPageText } = require("../text/text-cleaning.js");
const {
  createPostgresFundingRepairRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  createPostgresWebPageCorpusStore
} = require("../storage/postgres/crawler/postgres-web-page-corpus-store.js");
const { createCrawlerService } = require("../crawler/crawler-service.js");
const { createCrawlerPageRuntime } = require("../crawler/crawler-page-runtime.js");
const { createUsCompanySearchService } = require("../crawler/us-search-service.js");
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const { createSignalWithTimeout } = require("../ai/model-request-executor.js");
const { createUsCompanyEnrichmentService } = require("../us-company/enrichment-service.js");
const { createUsCompanyIngestService } = require("../us-company/ingest-service.js");
const { createModelAnalysisService } = require("../ai/model-analysis-service.js");
const { createCompanyModelAnalysisCapabilities } = require("../company/public.js");
const { createUsCompanyModelAnalysisCapabilities } = require("../us-company/public.js");
const { NO_EVIDENCE_TEXT } = require("../shared/no-evidence-text.js");
const {
  companyToCandidate,
  hasFinancingChange,
  id,
  mergeFinancingEvents,
  needsFinancingSupplement,
  readPositiveInt,
  resetGeneratedFinancingSections,
  selectTargets,
  summarizeFinancing
} = require("./supplement-us-company-financing-helpers.js");

const ROOT_DIR = path.resolve(__dirname, "..");
const MIN_PARSED_TEXT_LENGTH = 20;
const DEFAULT_LIMITS = {
  maxSearchQueries: readPositiveInt(getRuntimeEnvValue("US_COMPANY_RADAR_MAX_SEARCH_QUERIES"), 8),
  maxCandidatePages: readPositiveInt(getRuntimeEnvValue("US_COMPANY_RADAR_MAX_CANDIDATE_PAGES"), 10),
  maxHydratedPages: readPositiveInt(getRuntimeEnvValue("US_COMPANY_RADAR_MAX_HYDRATED_PAGES"), 8),
  targetUsablePages: readPositiveInt(getRuntimeEnvValue("US_COMPANY_RADAR_TARGET_USABLE_PAGES"), 5),
  pageFetchTimeoutMs: readPositiveInt(getRuntimeEnvValue("CRAWLER_PAGE_FETCH_TIMEOUT_MS"), 12000),
  directBingResultLimit: readPositiveInt(getRuntimeEnvValue("US_COMPANY_RADAR_DIRECT_BING_RESULT_LIMIT"), 5)
};
const US_COMPANY_SEARCH_INTENTS = [
  { key: "overview", query: "{company}" },
  { key: "official", query: "{company} official website company product" },
  { key: "founders", query: "{company} founders CEO leadership team" },
  { key: "funding", query: "{company} funding round investors valuation Series A seed" },
  { key: "news", query: "{company} startup funding news TechCrunch Crunchbase" },
  { key: "product", query: "{company} product customers business model" }
];

async function main() {
  const options = parseArgs(process.argv.slice(2));
  await loadEnvFile(path.join(ROOT_DIR, ".env"));
  const { dataAccess: store, webPageCorpusStore } = createPostgresFundingRepairRuntimeStorage({});
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  const appendAuditEvent = async (type, detail) => store.recordAuditEvent?.({
    id: id("audit"),
    type,
    at: new Date().toISOString(),
    detail
  });
  try {
    await store.ensureSchema();
    const services = createServices({ appendAuditEvent, store, webPageCorpusStore });
    const records = await store.readUsCompanyRecords();
    const targets = selectTargets(records, options);
    const results = [];
    for (const company of targets) {
      const result = await supplementCompany(company, { store, services, options });
      results.push(result);
    }
    writeStdout(JSON.stringify({
      ok: true,
      mode: options.execute ? "execute" : "dry-run",
      total: targets.length,
      changed: results.filter((item) => item.changed).length,
      results
    }, null, 2));
  } finally {
    await store.close?.().catch(() => {});
  }
}

function parseArgs(argv = []) {
  const options = {
    execute: false,
    ids: [],
    names: [],
    limit: 0,
    all: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--dry-run") options.execute = false;
    else if (arg === "--all") options.all = true;
    else if (arg === "--id") options.ids.push(String(argv[++index] || "").trim());
    else if (arg === "--name") options.names.push(String(argv[++index] || "").trim());
    else if (arg === "--limit") options.limit = Math.max(0, Number.parseInt(argv[++index], 10) || 0);
    else if (arg === "--help" || arg === "-h") options.help = true;
  }
  if (options.help) {
    writeStdout("Usage: node scripts/supplement-us-company-financing.js [--dry-run] [--execute] [--all] [--id ID] [--name NAME] [--limit N]");
    process.exit(0);
  }
  options.ids = options.ids.filter(Boolean);
  options.names = options.names.filter(Boolean);
  return options;
}

function createServices({ appendAuditEvent, store, webPageCorpusStore: injectedWebPageCorpusStore = null }) {
  const throwIfAborted = (signal) => {
    if (signal?.aborted) {
      const error = new Error("任务已终止");
      error.name = "AbortError";
      throw error;
    }
  };
  const isAbortError = (error) => error?.name === "AbortError";
  const signalWithTimeout = createSignalWithTimeout;
  const structuredJsonModelService = createStructuredJsonModelService({
    readRuntimeEnv: getRuntimeEnvValue,
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout
  });
  const webPageCorpusStore = injectedWebPageCorpusStore || createPostgresWebPageCorpusStore({
    query: store.query,
    ensureSchema: store.ensureSchema
  });
  const pageRuntime = createCrawlerPageRuntime({
    rootDir: ROOT_DIR,
    pythonPath: path.join(ROOT_DIR, ".venv/bin/python"),
    crawl4aiPythonPath: getRuntimeEnvValue("CRAWL4AI_PYTHON") || path.join(ROOT_DIR, ".venv-crawl4ai/bin/python"),
    cleanPublicPageText,
    minParsedTextLength: MIN_PARSED_TEXT_LENGTH,
    webPageCorpusStore,
    structuredJsonModelService,
    appendAuditEvent,
    cacheTtlMs: readPositiveInt(getRuntimeEnvValue("WEB_PAGE_CACHE_TTL_MS"), 24 * 60 * 60 * 1000),
    cacheMaxEntries: readPositiveInt(getRuntimeEnvValue("WEB_PAGE_CACHE_MAX_ENTRIES"), 200)
  });
  const usCompanySearchProvider = createUsCompanySearchService({
    appendAuditEvent,
    throwIfAborted,
    isAbortError,
    maxSearchQueries: DEFAULT_LIMITS.maxSearchQueries,
    maxCandidatePages: DEFAULT_LIMITS.maxCandidatePages,
    resultLimit: DEFAULT_LIMITS.directBingResultLimit
  });
  const crawlerService = createCrawlerService({
    crawlerRuntimeConfig: getCrawlerRuntimeConfig,
    companySearchIntents: US_COMPANY_SEARCH_INTENTS,
    minParsedTextLength: MIN_PARSED_TEXT_LENGTH,
    defaultSearchTimeoutMs: 12000,
    noEvidenceText: NO_EVIDENCE_TEXT,
    cleanPublicPageText,
    webContentExtractor: pageRuntime.webContentExtractor,
    webPageCacheService: pageRuntime.webPageCacheService,
    pageContentQualityService: pageRuntime.pageContentQualityService,
    pageContentAiAuditService: pageRuntime.pageContentAiAuditService,
    searchLimits: DEFAULT_LIMITS,
    appendAuditEvent,
    getCrawlerConfig: getRuntimeUsCompanyRadarCrawlerConfig,
    configuredSearchProvider: usCompanySearchProvider,
    throwIfAborted,
    isAbortError,
    signalWithTimeout
  });
  const modelAnalysisService = createModelAnalysisService({
    readRuntimeEnv: getRuntimeEnvValue,
    createCompanyModelAnalysisCapabilities,
    createUsCompanyModelAnalysisCapabilities,
    getModelConfig,
    appendAuditEvent,
    buildSystemPrompt: () => "",
    buildModelInput: () => ({ text: "" }),
    analyzeLocally: () => ({}),
    normalizeResult: (value) => value || {},
    normalizeType: (value) => value,
    isAbortError,
    signalWithTimeout
  });
  return {
    crawlerService,
    isAbortError,
    signalWithTimeout,
    enrichmentService: createUsCompanyEnrichmentService({
      crawlerService,
      aiNormalizer: (candidate, pages, context) => modelAnalysisService.normalizeUsCompanyRadarCandidate(candidate, pages, context)
    }),
    classifyCompanyDirectory: (company, taxonomy, context) => modelAnalysisService.classifyCompanyDirectory(company, taxonomy, context),
    appendAuditEvent,
    ingestService: null
  };
}

function getRuntimeUsCompanyRadarCrawlerConfig() {
  const base = getUsCompanyRadarCrawlerConfig();
  return {
    ...base,
    enabled: "1",
    scope: "us_company_radar",
    startupSiteEnabled: "0",
    searchLanguage: base.searchLanguage || "en-US",
    searchCategories: base.searchCategories || "general,news",
    directBingBaseUrl: base.directBingBaseUrl || "https://www.bing.com",
    directBingBaseUrls: [
      ...(Array.isArray(base.directBingBaseUrls) ? base.directBingBaseUrls : []),
      base.directBingBaseUrl,
      "https://www.bing.com"
    ].filter(Boolean)
  };
}

async function supplementCompany(company = {}, { store, services, options }) {
  const current = await store.readUsCompanyById(company.id);
  const sources = await store.readUsCompanySources(company.id);
  const before = summarizeFinancing(current || company, sources);
  const candidate = companyToCandidate(current || company, sources);
  const enriched = await services.enrichmentService.enrichCandidate(candidate, {
    config: { autoEnrichEnabled: "1" },
    queryLimit: DEFAULT_LIMITS.maxSearchQueries,
    maxCandidatePages: DEFAULT_LIMITS.maxCandidatePages
  });
  const afterCandidate = {
    ...(current || company),
    ...enriched,
    id: company.id,
    usCompanyId: company.id,
    publishedUsCompanyId: company.id,
    fundingEvents: mergeFinancingEvents(enriched.fundingEvents, (current || company).fundingEvents)
  };
  resetGeneratedFinancingSections(afterCandidate);
  const after = summarizeFinancing(afterCandidate, []);
  let writeResult = null;
  if (options.execute) {
    const ingestService = createUsCompanyIngestService({
      usCompanyStore: store,
      classifyCompanyDirectory: services.classifyCompanyDirectory,
      appendAuditEvent: services.appendAuditEvent
    });
    writeResult = await ingestService.publishCandidate(afterCandidate, {
      companyId: company.id,
      actor: "scripts/supplement-us-company-financing",
      reason: "US company financing supplement",
      updatedAt: new Date().toISOString()
    });
  }
  return {
    id: company.id,
    title: company.title,
    changed: Boolean(writeResult?.ok && hasFinancingChange(before, after)),
    wrote: Boolean(writeResult?.ok),
    before,
    after,
    enrichmentStatus: enriched.enrichmentStatus || "",
    evidenceCount: Array.isArray(enriched.sourceEvidence) ? enriched.sourceEvidence.length : 0,
    materials: Array.isArray(enriched.sourceMaterials) ? enriched.sourceMaterials.length : 0,
    error: enriched.enrichmentError || writeResult?.error || ""
  };
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || String(error));
    process.exit(1);
  });
}

module.exports = {
  createServices,
  needsFinancingSupplement,
  selectTargets,
  summarizeFinancing
};
