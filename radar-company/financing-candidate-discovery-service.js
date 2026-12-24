"use strict";

const { semanticOperation } = require("./semantic-service-recovery.js");
const { Result } = require("../shared/result.js");
const { searchUnitRuntimeRevision } = require("./financing-search-checkpoint-revisions.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { observeModelCall, recordModelResultWarnings } = require("../shared/model-call-observation.js");
const { runFinancingDiscoveryModel } = require("./financing-discovery-model-checkpoint.js");
const { executeModelRequest } = require("../ai/public.js");
const { dedupeCandidates, normalizeFinancingCandidateFields, cleanCell } = require("./auto-ingest-utils.js");
const { cleanCompanyName } = require("./title-utils.js");
const {
  createFinancingCandidateSemanticNormalizationService
} = require("./financing-candidate-semantic-normalization-service.js");
const { applyRadarCompanyNameNormalization } = require("./radar-company-name-normalizer.js");
const { applyFinancingCandidateContract } = require("./financing-candidate-contract.js");
const {
  collectText,
  extractJsonArray,
  parseJsonObjectFromText
} = require("./financing-discovery-json-utils.js");
const {
  DISCOVERY_DEFAULTS,
  buildFinancingQueries,
  buildFinancingExtractionSourceText,
  compactFinancingSearchResult,
  normalizeSourceUrl
} = require("./financing-discovery-source-utils.js");
const { parseItjuziRssCandidates, parseRssItems } = require("./financing-discovery-rss-service.js");
const { createFinancingCandidateSourceStore } = require("./financing-candidate-source-store.js");
const {
  buildCandidateExtractionPrompt,
  buildCandidateSemanticNormalizationPrompt
} = require("./financing-discovery-prompts.js");

function createFinancingCandidateDiscoveryService(deps = {}) {
  const fetchImpl = deps.fetch || globalThis.fetch;
  const audit = createAuditRecorder(deps.appendAuditEvent);
  const getCrawlerRuntime = deps.getCrawlerRuntime;
  const createId = deps.id || defaultId;
  const now = deps.now || (() => new Date());
  const { storeRadarCandidateSourceText } = createFinancingCandidateSourceStore({
    sourceDir: deps.sourceDir,
    maxSnapshotBytes: deps.sourceSnapshotMaxBytes
  });
  const recordFailure = createDiscoveryFailureRecorder(audit);
  const discoverFromItjuzi = createSafeCandidateDiscovery((config, context) => config.itjuziRssEnabled
    ? runStage(context, "rss", { url: config.itjuziRssUrl || DISCOVERY_DEFAULTS.itjuziRssUrl, lookbackDays: config.lookbackDays },
      () => fetchItjuziRssCandidates(config, context)) : []);
  const semanticNormalizationService = createFinancingCandidateSemanticNormalizationService({
    callSemanticModel: deps.callSemanticModel || callAiCandidateSemanticNormalizer,
    deferBatchNormalization: deps.deferSemanticNormalization ?? true,
    isConfigured: deps.isSemanticModelConfigured,
    recordAudit: (type, detail) => audit.record(type, detail)
  });

  async function discoverFinancingCandidates(config, context = {}) {
    return (await discoverFinancingScan(config, context)).candidates;
  }

  async function discoverFinancingScan(config, context = {}) {
    const search = await discoverFromSearch(config, context);
    const rss = await discoverFromItjuzi(config, context);
    await observeModelCall(context, "FINANCING_DISCOVERY_AUDIT_UNCONFIRMED", () => recordDiscoveryAudit(search, rss, config));
    const candidates = dedupeCandidates([...rss.candidates, ...search.candidates]).slice(0, DISCOVERY_DEFAULTS.maxRunCandidates);
    const failures = [["search", search.failure], ["extraction", search.extractionError], ["rss", rss.failure]]
      .filter(([, error]) => error).map(([stage, error]) => ({ stage,
        code: String(error.code || "RADAR_SCAN_SOURCE_FAILED"), message: error.message || String(error) }));
    failures.push(...(search.result.providerFailures || []).map(failure => ({ stage: "search", ...failure,
      resumable: search.result.queryResumeSupported === true })));
    const warnings = [...(search.result.providerWarnings || []).map(warning => ({ stage: "search", ...warning })),
      ...(context.modelCallWarnings || []).map(warning => ({ stage: "model", ...warning }))];
    const sources = {
      search: { enabled: Boolean(config.configuredSearchEnabled), candidates: search.candidates.length,
        failed: Boolean(search.failure || search.extractionError || search.result.providerFailures?.length) },
      rss: { enabled: Boolean(config.itjuziRssEnabled), candidates: rss.candidates.length, failed: Boolean(rss.failure) }
    };
    const outcome = failures.length ? candidates.length ? "partial" : "failed" : candidates.length ? "succeeded" : "empty";
    return failures.length ? Result.fail("扫描存在未完成来源，已保留可用候选", {
      code: candidates.length ? "RADAR_SCAN_PARTIAL" : "RADAR_SCAN_DISCOVERY_FAILED", candidates, failures, warnings, sources, outcome
    }) : Result.ok({ candidates, failures, warnings, sources, outcome });
  }

  async function discoverFromSearch(config, context) {
    let result = { pages: [], urls: [], providers: [] };
    if (!config.configuredSearchEnabled) return { result, candidates: [], failure: null, extractionError: null };
    try {
      if (!context.scanCrawlerRuntime && typeof getCrawlerRuntime !== "function") throw new Error("融资雷达搜索运行时未配置");
      const runtime = context.scanCrawlerRuntime || await getCrawlerRuntime();
      const { crawlerService, checkpointRevision } = runtime;
      const subject = `最近${config.lookbackDays}天创业公司融资`;
      const queries = buildFinancingQueries(config).slice(0, Math.max(1, config.maxSearchQueries || DISCOVERY_DEFAULTS.maxSearchQueries))
        .map((query, index) => ({ key: `融资${index + 1}`, query }));
      const rawResult = await runStage(context, "search", { subject, queries, runtimeRevision: checkpointRevision },
        () => crawlerService.fetchConfiguredSearchInfo(subject, queries, context.scanCheckpoint?.runSearchUnit
          ? { ...context, searchCheckpoint: {
            run: (input, action, options) => context.scanCheckpoint.runSearchUnit({ ...input,
              runtimeRevision: searchUnitRuntimeRevision(runtime, input) }, action, options)
          } } : context));
      result = compactFinancingSearchResult(rawResult, config);
      try {
        return { result, candidates: await runStage(context, "extraction", {
          sourceText: buildFinancingExtractionSourceText(result, config), pages: result.pages, lookbackDays: config.lookbackDays,
          model: config.extractionModel, endpoint: config.extractionBaseUrl
        }, () => extractCandidatesFromSearchMaterials(result, config, context)), failure: null, extractionError: null };
      } catch (error) {
        return { result, candidates: [], failure: null, extractionError: error };
      }
    } catch (error) {
      return { result, candidates: [], failure: error, extractionError: null };
    }
  }

  async function recordDiscoveryAudit(search, rss, config) {
    const result = search.result || {};
    if (result.providers?.length || result.urls?.length) {
      await audit.record("financing.radar.search_sources", {
        actor: "融资雷达后台",
        providers: result.providers || [],
        urls: (result.urls || []).slice(0, 20),
        hydratedPages: (result.pages || []).filter((page) => String(page.rawText || "").trim().length >= DISCOVERY_DEFAULTS.minParsedTextLength).length
      });
    }
    await recordFailure(search.failure, "configured-search");
    await recordFailure(search.extractionError, "configured-search-extraction");
    await recordFailure(rss.failure, "itjuzi-rss");
    if (config.configuredSearchEnabled && !(result.pages || []).length && !search.candidates.length && !rss.candidates.length) {
      await audit.record("financing.radar.search_failure", {
        actor: "融资雷达后台",
        failures: ["搜索聚合未返回可用网页"]
      });
    }
  }

  async function fetchItjuziRssCandidates(config, context = {}) {
    if (!config.itjuziRssEnabled) return [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(5000, config.timeoutMs || 30000));
    const url = config.itjuziRssUrl || DISCOVERY_DEFAULTS.itjuziRssUrl;
    try {
      const response = await fetchImpl(url, {
        signal: controller.signal,
        headers: {
          Accept: "application/rss+xml, application/xml, text/xml, */*",
          "User-Agent": "EnterpriseWiki/0.1"
        }
      });
      if (!response.ok) throw new Error(`IT桔子 RSS HTTP ${response.status}`);
      const xml = await response.text();
      const rawCandidates = parseItjuziRssCandidates(xml, config.lookbackDays, url, { id: createId });
      const candidates = await semanticNormalizationService.normalizeCandidates(rawCandidates, config, context);
      await observeModelCall(context, "FINANCING_RSS_AUDIT_UNCONFIRMED", () => audit.record("financing.radar.itjuzi_rss", {
        actor: "融资雷达后台",
        url,
        items: parseRssItems(xml).length,
        candidates: candidates.length,
        companies: candidates.slice(0, 12).map((item) => item.companyName)
      }));
      return candidates;
    } finally {
      clearTimeout(timer);
    }
  }

  async function normalizePendingCandidateSemantics(candidate, config, context = {}) {
    return semanticNormalizationService.normalizeCandidate(candidate, config, context);
  }

  async function callAiCandidateSemanticNormalizer(candidate = {}, config = {}, context = {}) {
    return postExtractionModel(
      config,
      1200,
      buildCandidateSemanticNormalizationPrompt(candidate),
      "融资候选语义核验模型",
      (payload) => parseJsonObjectFromText(collectText(payload)),
      context,
      semanticOperation(candidate.semanticNormalization)
    );
  }

  async function extractCandidatesFromSearchMaterials(searchResult, config, context) {
    const sourceText = buildFinancingExtractionSourceText(searchResult, config);
    if (!sourceText) return [];
    if (!config.extractionApiKey) throw new Error("融资抽取模型 API Key 未配置");
    const text = await postExtractionModel(
      config,
      4200,
      buildCandidateExtractionPrompt(sourceText, config),
      "融资抽取模型",
      collectText,
      context
    );
    const candidates = await attachCandidateSourcePages(
      parseCandidatesFromText(text),
      searchResult.pages || [],
      config
    );
    return semanticNormalizationService.normalizeCandidates(candidates, config, context);
  }

  async function postExtractionModel(config, maxTokens, prompt, label, parseResponse, context = {}, operation = "financing_candidate_extraction") {
    return runFinancingDiscoveryModel({ context, config, maxTokens, prompt, operation, run: async (callContext, confirmValue) => {
      const result = await executeModelRequest({
        config: { model: config.extractionModel, provider: "financing-extraction", baseUrl: config.extractionBaseUrl },
        label, operation, prompt, maxTokens, context: callContext,
        modelRequestUrl: () => config.extractionBaseUrl,
        requestHeaders: { "x-api-key": config.extractionApiKey, "anthropic-version": "2023-06-01" },
        timeoutMs: Math.max(5000, config.timeoutMs || 30000), maxAttempts: 1,
        fetchImpl, appendAuditEvent: deps.appendAuditEvent,
        usage: { type: "融资雷达候选核验" },
        preserveResultOnConfirmationFailure: true,
        beforeSuccessSettlement: confirmValue ? ({ value }) => confirmValue(value) : undefined,
        parseResponse: payload => {
          const value = parseResponse(payload);
          if (!value) throw new Error(`${label}未返回 JSON 对象`);
          return value;
        }
      });
      recordModelResultWarnings(callContext, result);
      return result.value;
    } });
  }

  async function attachCandidateSourcePages(candidates = [], pages = [], config = {}) {
    const pagesByUrl = new Map((pages || [])
      .filter((page) => page?.url)
      .map((page) => [normalizeSourceUrl(page.url), page]));
    return Promise.all((candidates || []).map(async (candidate) => {
      const page = pagesByUrl.get(normalizeSourceUrl(candidate.sourceUrl));
      if (!page) return applyFinancingCandidateContract(applyRadarCompanyNameNormalization(candidate).candidate);
      const stored = await storeRadarCandidateSourceText(candidate, cleanCell(page.rawText || page.searchSummary || ""), config);
      return applyFinancingCandidateContract(applyRadarCompanyNameNormalization({
        ...candidate,
        sourceTitle: cleanCell(page.title || ""),
        sourceText: stored.preview,
        sourceTextRef: stored.ref,
        sourceTextTruncated: stored.truncated
      }).candidate);
    }));
  }

  function normalizeCandidate(raw = {}) {
    const candidate = normalizeFinancingCandidateFields({
      id: createId("financing_candidate"),
      companyName: cleanCompanyName(raw.companyName || raw.company || raw.name),
      financingDate: cleanCell(raw.financingDate || raw.date || raw.time),
      round: cleanCell(raw.round || raw.stage),
      amount: cleanCell(raw.amount || raw.financingAmount),
      investors: normalizeInvestors(raw.investors || raw.investor),
      industry: cleanCell(raw.industry || raw.field),
      summary: cleanCell(raw.summary || raw.description),
      sourceUrl: cleanCell(raw.sourceUrl || raw.url || raw.link),
      discoveredAt: now().toISOString()
    }, JSON.stringify(raw));
    return applyFinancingCandidateContract(applyRadarCompanyNameNormalization(candidate).candidate);
  }

  function parseCandidatesFromText(text) {
    const json = extractJsonArray(text);
    if (!json) return [];
    try {
      const parsed = JSON.parse(json);
      return Array.isArray(parsed) ? parsed.map(normalizeCandidate).filter((item) => item.companyName) : [];
    } catch {
      return [];
    }
  }

  return {
    discoverFinancingCandidates,
    discoverFinancingScan,
    fetchItjuziRssCandidates,
    normalizePendingCandidateSemantics,
    parseCandidatesFromText,
    storeRadarCandidateSourceText
  };
}

function createDiscoveryFailureRecorder(audit) {
  return async (error, source) => {
    if (!error) return;
    await audit.record("financing.radar.search_failure", {
      actor: "融资雷达后台",
      source,
      reason: error?.message || String(error)
    });
  };
}

function runStage(context, name, input, action) {
  return context?.scanCheckpoint?.runStage ? context.scanCheckpoint.runStage(name, input, action) : action();
}

function createSafeCandidateDiscovery(discover) {
  return async (config, context) => {
    try {
      return { candidates: await discover(config, context), failure: null };
    } catch (error) {
      return { candidates: [], failure: error };
    }
  };
}

function normalizeInvestors(value) {
  if (Array.isArray(value)) return value.map(cleanCell).filter(Boolean).join("、");
  return cleanCell(value);
}

function defaultId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

module.exports = {
  DISCOVERY_DEFAULTS,
  buildFinancingQueries,
  buildFinancingExtractionSourceText,
  compactFinancingSearchResult,
  createFinancingCandidateDiscoveryService,
  parseItjuziRssCandidates,
  parseRssItems
};
