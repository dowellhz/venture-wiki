"use strict";
const { createProfileExecutionRequest } = require("../shared/profile-execution-context.js");

const { Result } = require("../shared/result.js");
const { parseHttpEvidenceUrls } = require("../shared/evidence-url-list.js");
const { buildUsCompanyRecord } = require("./profile-builder.js");
const { buildUsCompanyVersionSnapshot } = require("./funding/funding-version-service.js");
const { normalizeText, extractCompanyNameFromFundingTitle } = require("./candidate-utils.js");
const { classifyUsCompanySource, hostname } = require("./source-classifier.js");
const { createSourceRelevanceService } = require("./enrichment/source-relevance-service.js");
const { withRetry } = require("../shared/retry.js");
const { createLogger } = require("../shared/logger.js");
const { createUsCompanySourceSupplementPipeline } = require("./source-supplement-checkpoint-service.js");
const {
  attachAcceptedSourceIds,
  buildAnalysisPages,
  buildIdentityCompany,
  createSourceSupplementArtifacts,
  fieldMappingsForUrl,
  lineageForUrl,
  markAttemptRelevance,
  mergeSources,
  mergeUrls,
  normalizeUrl,
  selectReconciledFields
} = require("./source-supplement-artifacts.js");

const defaultLogger = createLogger({ name: "us-company-source-supplement" });

const { isCandidateRelevantPage } = createSourceRelevanceService({
  classifyUsCompanySource,
  extractCompanyNameFromFundingTitle,
  hostname,
  normalizeText
});

function createUsCompanySourceSupplementService({
  store = null,
  crawlerService = null,
  aiNormalizer = null,
  profileService = null,
  profileSourceCompletionService = null,
  candidatePatchService = null,
  sourceProcessingService = null,
  checkpointStore = store,
  pipelineConfig = {},
  appendAuditEvent = async () => {},
  companyProfileV2Options = {},
  fetchRetryOptions = {},
  logger = defaultLogger,
  now = () => new Date().toISOString()
} = {}) {
  const { buildSource, mergeMaterials } = createSourceSupplementArtifacts({ classifyUsCompanySource });
  const recordProcessingAttempts = createSourceProcessingAttemptRecorder({ sourceProcessingService, logger });
  async function supplement(payload = {}) {
    const validation = validateSupplementRequest(payload, {
      store, crawlerService, aiNormalizer, profileService, candidatePatchService
    });
    if (!validation.ok) return validation;
    const { companyId, urls } = validation;
    const company = await store.readUsCompanyById(companyId);
    if (!company) return Result.fail("US company not found");
    const identityCompany = buildIdentityCompany(company);
    const [sources, versions] = await Promise.all([
      store.readUsCompanySources(companyId),
      store.readUsCompanyVersions?.(companyId, { limit: 20 }) || []
    ]);
    const actor = payload.actor || "当前用户";
    const existingUrls = new Set(sources.map((source) => normalizeUrl(source?.url || source?.sourceUrl || "")).filter(Boolean));
    const pipeline = createUsCompanySourceSupplementPipeline({
      checkpointStore, company, urls, sources,
      config: pipelineConfig,
      modelRevision: profileService.getRevision?.() || "injected-profile-v1",
      steps: [
        { name: "fetched", run: ({ signal }) => fetchPages(company, urls, signal) },
        { name: "assessed", usesModel: true, run: async ({ artifacts, signal }) => {
          const { pages, attempts } = structuredClone(artifacts.fetched);
          if (!pages.length) return { attempts, acceptedPages: [], message: "提交的 URL 均未读取到可用正文。" };
          let aiPatch;
          try {
            aiPatch = await aiNormalizer(identityCompany, buildAnalysisPages(sources, pages), {
              source: "us_company_manual_source", actor, signal
            });
          } catch (error) {
            await recordProcessingAttempts(companyId, attempts.map((attempt) => (
              attempt.status === "fetched"
                ? { ...attempt, status: "failed", error: `来源相关性判断失败：${error?.message || String(error)}` }
                : attempt
            )));
            throw new Error(`来源相关性判断失败：${error?.message || String(error)}`, { cause: error });
          }
          const acceptedPages = pages.filter((page) => !existingUrls.has(normalizeUrl(page.url))
            && isCandidateRelevantPage(identityCompany, page, aiPatch, identityCompany));
          markAttemptRelevance(attempts, acceptedPages, existingUrls);
          const message = pages.every((page) => existingUrls.has(normalizeUrl(page.url)))
            ? "来源已经存在，未重复写入档案。" : "来源已读取，但内容与当前公司不匹配，未写入档案。";
          return { aiPatch, attempts, acceptedPages, message };
        } },
        { name: "prepared", run: async ({ artifacts, signal }) => {
          const { aiPatch, acceptedPages } = artifacts.assessed;
          if (!acceptedPages.length) return { skipped: true };
          const updatedAt = now();
      const addedSources = acceptedPages.map((page, index) => buildSource(companyId, page, index, updatedAt));
      const combinedSources = mergeSources(sources, addedSources);
      const reconciledFields = selectReconciledFields(
        candidatePatchService.applyAiCandidatePatch(identityCompany, aiPatch, { allowFundingClear: false })
      );
      const supplemented = {
        ...company,
        ...reconciledFields,
        sourceUrls: mergeUrls(company.sourceUrls, acceptedPages.map((page) => page.url)),
        sourceMaterials: mergeMaterials(company.sourceMaterials, acceptedPages, updatedAt),
        updatedAt
      };
      const completion = profileSourceCompletionService?.complete
        ? await profileSourceCompletionService.complete({
          company: supplemented,
          sources: combinedSources,
          context: { actor, signal }
        })
        : Result.ok({
          status: "skipped", reason: "source_completion_not_configured",
          company: supplemented, sources: combinedSources, addedSources: 0
        });
      const analysisCompany = completion.company || supplemented;
      const analysisSources = completion.sources || combinedSources;
          return { analysisCompany, analysisSources, completion, updatedAt, acceptedCount: addedSources.length };
        } },
        { name: "generated", usesModel: true, run: async ({ artifacts, signal, taskId, progress }) => {
          if (artifacts.prepared.skipped) return { skipped: true };
          try {
            return { enhanced: await profileService.enhanceCandidateProfile(artifacts.prepared.analysisCompany, createProfileExecutionRequest({
              sources: artifacts.prepared.analysisSources, versions,
              context: { actor, signal, taskId, retainGeneratedOnAbort: true, profileProgress: progress }
            })) };
          } catch (error) {
            throw new Error(`档案重建失败，来源未写入：${error?.message || String(error)}`, { cause: error });
          }
        } },
        { name: "rebuilt", run: async ({ artifacts }) => {
          if (artifacts.prepared.skipped) return { skipped: true };
          const { analysisCompany, analysisSources, completion, updatedAt, acceptedCount } = artifacts.prepared;
          const { enhanced } = artifacts.generated;
      const rebuilt = buildUsCompanyRecord({
        ...analysisCompany,
        ...enhanced,
        profileSourceCompletion: {
          status: completion.status,
          reason: completion.reason || "",
          error: completion.ok === false ? completion.error || "" : "",
          addedSources: Number(completion.addedSources || 0),
          completedAt: completion.completedAt || updatedAt
        }
      }, {
        companyId,
        now: updatedAt,
        sources: analysisSources,
        versions,
        companyProfileV2Options
      });
      const persistedSources = analysisSources.filter((source) => (
        !existingUrls.has(normalizeUrl(source?.url || source?.sourceUrl || ""))
      ));

          return { company: rebuilt, sources: persistedSources, updatedAt, acceptedCount };
        } },
        { name: "persisted", run: async ({ artifacts, signal, lease }) => {
          const { attempts, message } = artifacts.assessed;
          if (artifacts.rebuilt.skipped) return { companyId, attempts, accepted: 0, message };
          const { company: rebuilt, sources: persistedSources, updatedAt, acceptedCount } = artifacts.rebuilt;
          signal.throwIfAborted();
          const response = {
            companyId, attempts, accepted: acceptedCount, updatedAt,
            sourceRevision: rebuilt.fundingProjection?.sourceRevision || "",
            message: `已新增 ${acceptedCount} 个来源并重建海外公司档案。`
          };
          attachAcceptedSourceIds(response.attempts, persistedSources);
          const result = await store.commitUsCompanySourceSupplement({
            company: rebuilt, sources: persistedSources,
            version: { snapshot: buildUsCompanyVersionSnapshot(company), reason: "补充海外公司来源 URL",
              actor, source: "manual_source_supplement", createdAt: updatedAt },
            meta: { companyId, updatedAt, status: rebuilt.status || "已发布", pipelineLease: lease,
              expectedUpdatedAt: company.updatedAt || null,
              pipelineEffect: { step: "persisted", result: response } }
          });
          if (!result?.ok) throw Object.assign(new Error(result?.error || "来源补充持久化失败"), { code: result?.code });
          return response;
        } }
      ]
    });
    const result = await pipeline.run({ signal: payload.signal, actor, manualRetry: payload.manualRetry === true });
    if (!result.ok) return result;
    const response = result.artifacts.persisted;
    const analysis = { ...result.artifacts.assessed.aiPatch, ...result.artifacts.generated.enhanced,
      fieldEvidence: result.artifacts.rebuilt.company?.fieldEvidence };
    await recordProcessingAttempts(companyId, response.attempts, analysis);
    if (response.accepted) {
      try {
        await appendAuditEvent("us_company.sources.supplemented", {
          actor, companyId, title: company.title || company.nameEn || "", submitted: urls.length,
          taskId: result.taskId,
          accepted: response.accepted, rejected: response.attempts.filter((item) => item.evaluationStatus === "rejected").length
        });
      } catch (error) {
        logger.error("audit recording failed after source supplement commit", { companyId, error: error?.message || String(error) });
      }
    }
    return Result.ok(response);
  }

  async function fetchPages(company, urls, signal) {
    const pages = [];
    const attempts = [];
    for (const url of urls) {
      signal?.throwIfAborted();
      try {
        let fetchAttemptNo = 0;
        const fetchPage = withRetry(async () => {
          fetchAttemptNo += 1;
          const fetched = await crawlerService.fetchPublicPage(url, {
            companyName: company.title || company.nameEn || company.companyName || "",
            source: "us-company-manual-source", signal
          });
          const fetchedText = normalizeText(fetched?.text || fetched?.rawMarkdown || "");
          if (fetchedText.length < 80) throw new Error(fetched?.error || "未读取到可用正文");
          return fetched;
        }, {
          maxAttempts: 2,
          baseDelayMs: 250,
          maxDelayMs: 250,
          shouldRetry: (error) => !/安全规则拦截/.test(String(error?.message || "")),
          ...fetchRetryOptions
        });
        const fetched = await fetchPage();
        const text = normalizeText(fetched?.text || fetched?.rawMarkdown || "");
        const classification = classifyUsCompanySource({
          url: fetched?.url || url,
          title: fetched?.title || "",
          rawText: text
        });
        if (text.length < 80 || classification.blocked) {
          attempts.push({ url, status: "failed", error: fetched?.error || (classification.blocked ? "来源被安全规则拦截" : "未读取到可用正文") });
          continue;
        }
        const page = {
          url: String(fetched.url || url).trim(),
          title: normalizeText(fetched.title || url),
          rawText: text,
          publishedAt: String(fetched.publishedAt || "").trim(),
          sourceOrigin: "manual"
        };
        pages.push(page);
        attempts.push({ url: page.url, title: page.title, status: "fetched", evaluationStatus: "pending", attemptNo: fetchAttemptNo });
      } catch (error) {
        attempts.push({ url, status: "failed", error: error?.message || String(error) });
      }
    }
    return { pages, attempts };
  }

  return { supplement };
}

function createSourceProcessingAttemptRecorder({ sourceProcessingService, logger }) {
  return async function recordProcessingAttempts(companyId, attempts, analysis = {}) {
    if (!sourceProcessingService?.recordAttempts) return;
    try {
      await sourceProcessingService.recordAttempts(
        { ownerType: "us_company", ownerId: companyId },
        attempts.map((attempt) => ({
          ...attempt,
          status: attempt.status === "fetched"
            ? (attempt.evaluationStatus === "supporting" ? "accepted" : (attempt.evaluationStatus === "rejected" ? "rejected" : "fetched"))
            : attempt.status,
          adoptionStatus: attempt.evaluationStatus === "supporting" ? "adopted" : "not_adopted",
          fieldMappings: fieldMappingsForUrl(analysis, attempt.url),
          lineage: lineageForUrl(analysis, attempt.url)
        }))
      );
    } catch (error) {
      logger.error("source processing attempt recording failed", {
        companyId,
        error: error?.message || String(error)
      });
    }
  };
}

function validateSupplementRequest(payload, deps) {
  const companyId = String(payload.companyId || payload.entryId || "").trim();
  if (!companyId) return Result.fail("US company id required");
  if (!deps.store?.readUsCompanyById || !deps.store?.readUsCompanySources || !deps.store?.commitUsCompanySourceSupplement) {
    return Result.fail("US company source store required");
  }
  if (!deps.crawlerService?.fetchPublicPage) return Result.fail("网页抓取服务未配置");
  if (typeof deps.aiNormalizer !== "function") return Result.fail("海外公司来源相关性模型未配置");
  if (!deps.profileService?.enhanceCandidateProfile) return Result.fail("海外公司档案重建服务未配置");
  if (!deps.candidatePatchService?.applyAiCandidatePatch) return Result.fail("海外公司字段证据仲裁服务未配置");
  const urls = parseHttpEvidenceUrls(payload.urls ?? payload.urlText ?? payload.url, { maxUrls: 5 });
  return urls.length
    ? Result.ok({ companyId, urls })
    : Result.fail("请提交至少一个 http/https 来源 URL");
}

module.exports = {
  createUsCompanySourceSupplementService,
  _test: {
    attachAcceptedSourceIds,
    fieldMappingsForUrl,
    lineageForUrl,
    markAttemptRelevance,
    mergeMaterials: createSourceSupplementArtifacts({ classifyUsCompanySource }).mergeMaterials,
    buildAnalysisPages,
    mergeSources,
    mergeUrls,
    normalizeUrl,
    selectReconciledFields
  }
};
