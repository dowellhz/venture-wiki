import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import cliOutput from "../shared/cli-output.js";
import {
  buildPayload,
  formatMs,
  id,
  parseArgs,
  summarizeTimings
} from "./profile-company-ingest-helpers.mjs";
const { writeStdout } = cliOutput;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../text/text-cleaning.js");
const { templates, INTAKE_RULES, COMPANY_SEARCH_INTENTS, investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { createStateStore } = require("../storage/state/state-store.js");
const { createRadarReadonlyStateWriteGuard } = require("../storage/local/radar-readonly-state-write-guard.js");
const { createMaterialArchive } = require("../ingest/material/material-archive.js");
const {
  loadEnvFile,
  getModelConfig,
  getCrawlerConfig,
  getWebSearchConfig,
  getCrawlerRuntimeConfig, getRuntimeEnvValue,
  getMaterialArchiveLimits
} = require("../shared/runtime-config.js");
const { createCrawlerService } = require("../crawler/crawler-service.js");
const { createCrawlerPageRuntime } = require("../crawler/crawler-page-runtime.js");
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const { buildDeepSeekSystemPrompt } = require("../ai/wiki-analysis-prompt.js");
const { createModelAnalysisService } = require("../ai/model-analysis-service.js");
const { createCompanyModelAnalysisCapabilities } = require("../company/public.js");
const { createWikiTextNormalizer } = require("../text/wiki-text-normalizer.js");
const { createResearchAgentService } = require("../company/public.js");
const { createEmbeddingRagService } = require("../rag/embedding-rag-service.js");
const { createLocalModelRevisionReader } = require("../rag/local-model-revision.js");
const { createRerankerService } = require("../rag/reranker-service.js");
const { createJobManager } = require("../storage/jobs/job-manager.js");
const {
  createIngestService,
  analyzeMaterialLocally,
  normalizeAnalysisResult,
  normalizeType,
  selectSectionsForAnalysis,
  syncCompanyIntroSection,
  normalizeCompanyTaxonomy
} = require("../ingest/ingest-service.js");
const { nowIso } = require("../shared/date-utils.js");

await loadEnvFile(path.join(rootDir, ".env"));

const args = parseArgs(process.argv.slice(2));
const companyName = args.company || args.name || "辰显光电";
const sourceUrl = args.url || "https://www.itjuzi.com/investevent/14699658";
const profileDir = path.resolve(args.outDir || path.join(tmpdir(), "enterprise-wiki-profile-company-ingest"));
const dataDir = path.join(profileDir, "data");
const materialsDir = path.join(dataDir, "materials");
const minParsedTextLength = readPositiveIntEnv("PROFILE_MIN_PARSED_TEXT_LENGTH", 20);
const companySummarySectionMaxLength = 300;
const defaultSearchTimeoutMs = readPositiveIntEnv("CHROMIUM_SEARCH_TIMEOUT_MS", 12000);
const crawlerSearchLimits = {
  maxSearchQueries: readPositiveIntEnv("CRAWLER_MAX_SEARCH_QUERIES", 3),
  maxCandidatePages: readPositiveIntEnv("CRAWLER_MAX_CANDIDATE_PAGES", 6),
  maxHydratedPages: readPositiveIntEnv("CRAWLER_MAX_HYDRATED_PAGES", 6),
  targetUsablePages: readPositiveIntEnv("CRAWLER_TARGET_USABLE_PAGES", 3),
  pageFetchTimeoutMs: readPositiveIntEnv("CRAWLER_PAGE_FETCH_TIMEOUT_MS", 12000),
  searchResultLimit: readPositiveIntEnv("CHROMIUM_SEARCH_MAX_RESULTS", 4)
};

const timings = [];
const stateStore = createStateStore({
  prepareStateWrite: createRadarReadonlyStateWriteGuard({ isPostgresEnabled: () => false }),
  dataDir,
  stateFile: path.join(dataDir, "state.json"),
  auditFile: path.join(dataDir, "audit-log.jsonl"),
  id
});
await stateStore.ensureDataDir();
const { appendAuditEvent, readState, writeState } = stateStore;
const { throwIfAborted, isAbortError, signalWithTimeout } = createJobManager({ id, appendAuditEvent });
const wikiTextNormalizer = createWikiTextNormalizer({
  templates,
  intakeRules: INTAKE_RULES,
  companySummarySectionMaxLength,
  cleanPublicPageText,
  isWebsiteBoilerplateLine,
  stripExternalCitationNumbers
});
const {
  normalizeWikiText
} = wikiTextNormalizer;

const structuredJsonModelService = createStructuredJsonModelService({
  readRuntimeEnv: getRuntimeEnvValue,
  getModelConfig,
  appendAuditEvent,
  signalWithTimeout
});
const pageRuntime = createCrawlerPageRuntime({
  rootDir,
  pythonPath: path.join(rootDir, ".venv/bin/python"),
  crawl4aiPythonPath: getRuntimeEnvValue("CRAWL4AI_PYTHON") || path.join(rootDir, ".venv-crawl4ai/bin/python"),
  cleanPublicPageText,
  minParsedTextLength,
  structuredJsonModelService,
  appendAuditEvent,
  cacheTtlMs: readPositiveIntEnv("WEB_PAGE_CACHE_TTL_MS", 24 * 60 * 60 * 1000),
  cacheMaxEntries: readPositiveIntEnv("WEB_PAGE_CACHE_MAX_ENTRIES", 200)
});
const crawlerService = createCrawlerService({
  crawlerRuntimeConfig: getCrawlerRuntimeConfig,
  companySearchIntents: COMPANY_SEARCH_INTENTS,
  minParsedTextLength,
  defaultSearchTimeoutMs,
  noEvidenceText: INTAKE_RULES.noEvidenceText,
  cleanPublicPageText,
  webContentExtractor: pageRuntime.webContentExtractor,
  webPageCacheService: pageRuntime.webPageCacheService,
  pageContentQualityService: pageRuntime.pageContentQualityService,
  pageContentAiAuditService: pageRuntime.pageContentAiAuditService,
  searchLimits: crawlerSearchLimits,
  appendAuditEvent,
  getCrawlerConfig,
  getWebSearchConfig,
  throwIfAborted,
  isAbortError,
  signalWithTimeout
});
const researchAgentService = createResearchAgentService({
  getRuntimeValue: getRuntimeEnvValue,
  crawlerService,
  getModelConfig,
  appendAuditEvent,
  templates,
  noEvidenceText: INTAKE_RULES.noEvidenceText,
  normalizeWikiText,
  signalWithTimeout,
  isAbortError
});
const rerankerService = createRerankerService({ readRuntimeEnv: getRuntimeEnvValue, appendAuditEvent, readLocalModelRevision: createLocalModelRevisionReader() });
const embeddingRagService = createEmbeddingRagService({
  readRuntimeEnv: getRuntimeEnvValue,
  templates,
  intakeRules: INTAKE_RULES,
  normalizeWikiText,
  cleanPublicPageText,
  vectorStore: null,
  rerankerService,
  appendAuditEvent
});
const ingestHelperDeps = {
  templates,
  intakeRules: INTAKE_RULES,
  investmentFieldTaxonomy,
  normalizer: wikiTextNormalizer
};
const modelAnalysisService = createModelAnalysisService({
  readRuntimeEnv: getRuntimeEnvValue,
  createCompanyModelAnalysisCapabilities,
  getModelConfig,
  appendAuditEvent,
  buildSystemPrompt: (material = {}) => buildDeepSeekSystemPrompt({
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy: normalizeCompanyTaxonomy(material.companyTaxonomy).length ? normalizeCompanyTaxonomy(material.companyTaxonomy) : investmentFieldTaxonomy
  }),
  buildModelInput: (material, context) => embeddingRagService.buildModelInput(material, context),
  analyzeLocally: (material) => analyzeMaterialLocally(material, ingestHelperDeps),
  normalizeResult: (result) => normalizeAnalysisResult(result, ingestHelperDeps),
  normalizeType: (type) => normalizeType(type, templates),
  isAbortError,
  signalWithTimeout
});
const materialArchive = createMaterialArchive({ rootDir: materialsDir, limits: getMaterialArchiveLimits() });
const ingestService = createIngestService({
  readState,
  writeState,
  appendAuditEvent,
  crawlerService,
  researchAgentService,
  modelAnalysisService,
  materialArchive,
  templates,
  intakeRules: INTAKE_RULES,
  investmentFieldTaxonomy,
  minParsedTextLength,
  cleanPublicPageText,
  throwIfAborted,
  id,
  now,
  normalizer: wikiTextNormalizer,
  autoApproveDraft: null,
  autoLintState: null,
  selectSectionsForAnalysis: (type, analysis, input) => selectSectionsForAnalysis(type, analysis, input, ingestHelperDeps),
  syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, wikiTextNormalizer)
});

const payload = buildPayload({ companyName, sourceUrl, args });
const startedAt = Date.now();
const context = {
  jobId: id("profile_company_ingest"),
  timings,
  reportProgress(event = {}) {
    const elapsedMs = Date.now() - startedAt;
    writeStdout(`[${formatMs(elapsedMs)}] [progress] ${event.stage || ""} ${event.message || ""}`.trim());
    if (event.detail) writeStdout(`  ${event.detail}`);
  }
};

const result = await ingestService.ingestMaterials(payload, context);
const state = await readState();
const latestDraft = (state.drafts || []).slice().reverse().find((draft) => draft.title === companyName) || null;
const timingSummary = summarizeTimings(timings);

writeStdout("\n=== Timing Top Events ===");
for (const item of timingSummary.topEvents.slice(0, 20)) {
  writeStdout(`${formatMs(item.durationMs)} ${item.eventType} ${item.operation || ""} ${item.label || ""} ${item.status || ""} ${item.field || item.group || ""}`.trim());
  if (item.reason) writeStdout(`  reason: ${item.reason}`);
}

writeStdout("\n=== Timing By Operation ===");
for (const item of timingSummary.byOperation.slice(0, 30)) {
  writeStdout(`${formatMs(item.totalMs)} total ${formatMs(item.maxMs)} max x${item.count} ${item.key}`);
}

writeStdout("\n=== Result ===");
writeStdout(JSON.stringify({
  ok: result.ok,
  error: result.error || "",
  elapsedMs: Date.now() - startedAt,
  profileDir,
  companyName,
  draftId: latestDraft?.id || result.draftId || "",
  draftStatus: latestDraft?.status || "",
  qualityScore: latestDraft?.quality?.score ?? null,
  qualityFindings: (latestDraft?.quality?.findings || []).map((item) => item.category),
  sectionLengths: latestDraft ? Object.fromEntries(Object.entries(latestDraft.sections || {}).map(([key, value]) => [key, String(value || "").length])) : {},
  timingCount: timings.length
}, null, 2));

function now() {
  return nowIso();
}

function readPositiveIntEnv(name, fallback) {
  const parsed = Number(getRuntimeEnvValue(name));
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}
