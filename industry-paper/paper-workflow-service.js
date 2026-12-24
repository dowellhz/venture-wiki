"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { createEntryPublishPort } = require("../entry/entry-publish-port.js");
const { createPaperDraftStorePort } = require("./paper-draft-store-port.js");
const { createPaperWorkflowContext } = require("./paper-workflow-context.js");
const { runPaperWorkflowPipeline } = require("./paper-workflow-pipeline.js");
const { createPaperWorkflowActions } = require("./paper-workflow-actions.js");
const { createPaperStorePort } = require("./paper-store-port.js");
const { transitionPaperStatus } = require("./paper-state-machine.js");
const {
  buildPaperReferenceSources,
  repairPaperAnalysisReferences
} = require("./paper-analysis-report-builder.js");
const { hashText, paperUrlVariants, singleLine } = require("./paper-utils.js");
const {
  buildInitialMetadataFromPayload,
  buildRetrySourcePayload,
  createNoopPaperStore
} = require("./paper-workflow-utils.js");

function createPaperWorkflowService({
  acquisitionService,
  parserService,
  metadataService,
  analysisService,
  finalizationService = null,
  paperStore = createNoopPaperStore(),
  draftStore = null,
  publishPort = null,
  wikiStore = null,
  approveDraft = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString(),
  id = (prefix) => `${prefix}_${Date.now().toString(36)}`
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  paperStore = createPaperStorePort(paperStore, { fallback: createNoopPaperStore() });
  draftStore = draftStore || createPaperDraftStorePort(wikiStore);
  publishPort = publishPort || createEntryPublishPort({ approveDraft });

  async function createPaperAnalysis(payload = {}, context = {}, options = {}) {
    const workflowContext = createPaperWorkflowContext({
      payload,
      context,
      initialPaper: options.existingPaper || null,
      runtime: { now, id },
      actions: createPaperWorkflowActions({
        analysisService,
        finalizationService,
        metadataService,
        parserService,
        paperStore,
        resolveIndustryEntry,
        readEarlyCitationMetadata,
        acquirePaperPdf,
        updateStatus,
        repairReferencesBeforeQuality,
        writeDraft,
        publishDraft,
        failPaper,
        now,
        id,
        audit
      })
    });
    return runPaperWorkflowPipeline(workflowContext, { now });
  }

  function isAnalysisReady() {
    return Boolean(analysisService?.isEnabled?.());
  }

  async function retryPaperAnalysis(paperId, payload = {}, context = {}) {
    const existing = await paperStore.readPaperById?.(paperId);
    if (!existing) return Result.fail("论文解读任务不存在");
    const previousSources = await paperStore.listPaperSources?.(paperId).catch(() => []);
    const previousSource = Array.isArray(previousSources) ? previousSources.find((source) => source.pdfRef || source.originalUrl || source.resolvedUrl) : null;
    return createPaperAnalysis({
      ...buildRetrySourcePayload(previousSource),
      ...payload,
      paperId,
      industryEntryId: existing.industryEntryId,
      title: payload.title || existing.title
    }, context, { existingPaper: existing });
  }

  async function resumePaperAnalysis(paperId, payload = {}, context = {}) {
    const existing = await paperStore.readPaperById?.(paperId);
    if (existing) return retryPaperAnalysis(paperId, payload, context);
    return createPaperAnalysis({ ...payload, paperId }, context);
  }

  async function readPaper(paperId) {
    const paper = await paperStore.readPaperById?.(paperId);
    if (!paper) return Result.fail("论文解读任务不存在");
    const sources = await paperStore.listPaperSources?.(paperId).catch(() => []);
    return Result.ok({ paper, sources: sources || [] });
  }

  async function acquirePaperPdf(payload = {}, context = {}) {
    const cachedSource = await findReusablePaperSource(payload);
    if (cachedSource?.pdfRef) {
      context.reportProgress?.({
        stage: "fetching",
        stageIndex: 1,
        message: "发现已归档论文 PDF，正在复用本地文件。",
        detail: cachedSource.pdfRef
      });
      const cached = await acquisitionService.acquire({
        sourceType: "upload",
        stagedPath: cachedSource.pdfRef,
        filename: cachedSource.data?.filename || "paper.pdf"
      }, context);
      if (cached.ok) {
        return Result.ok({
          ...cached,
          sourceType: "cached_pdf",
          originalUrl: cachedSource.originalUrl || payload.url || "",
          resolvedUrl: cachedSource.resolvedUrl || ""
        });
      }
    }
    return acquisitionService.acquire(payload, context);
  }

  async function findReusablePaperSource(payload = {}) {
    const urls = paperUrlVariants(payload.url);
    if (!urls.length || typeof paperStore.findReusablePaperSourceByUrl !== "function") return null;
    return paperStore.findReusablePaperSourceByUrl(urls).catch(() => null);
  }

  async function readEarlyCitationMetadata(payload = {}, context = {}) {
    if (!singleLine(payload.url)) return {};
    const initialMetadata = buildInitialMetadataFromPayload(payload);
    if (!initialMetadata.arxivId && !initialMetadata.doi && !initialMetadata.title) return {};
    context.reportProgress?.({
      stage: "metadata",
      stageIndex: 1,
      message: "正在读取论文页面元数据和引用数。",
      detail: initialMetadata.arxivId ? `arXiv ${initialMetadata.arxivId}` : (initialMetadata.doi || initialMetadata.title)
    });
    try {
      const enriched = await metadataService.enrich(initialMetadata);
      if (!enriched?.ok) return initialMetadata;
      context.reportProgress?.({
        stage: "metadata",
        stageIndex: 1,
        message: enriched.metadata?.citationCount ? "已读取论文引用数。" : "论文元数据已读取，引用数暂未获取。",
        detail: enriched.metadata?.citationCount
          ? `引用数：${enriched.metadata.citationCount}；来源：${enriched.metadata.citationSource || enriched.citationStatus || "未标注"}`
          : enriched.citationStatus || "not_available"
      });
      await audit.record("industry.paper.metadata.early_enriched", {
        title: enriched.metadata?.title || initialMetadata.title || "",
        arxivId: enriched.metadata?.arxivId || initialMetadata.arxivId || "",
        doi: enriched.metadata?.doi || initialMetadata.doi || "",
        citationCount: enriched.metadata?.citationCount || 0,
        citationSource: enriched.metadata?.citationSource || "",
        citationStatus: enriched.citationStatus || ""
      });
      return enriched.metadata || initialMetadata;
    } catch (error) {
      context.reportProgress?.({
        stage: "metadata",
        stageIndex: 1,
        message: "论文引用数读取失败，继续获取 PDF。",
        detail: error.message || String(error)
      });
      await audit.record("industry.paper.metadata.early_failed", {
        arxivId: initialMetadata.arxivId || "",
        doi: initialMetadata.doi || "",
        error: error.message || String(error)
      });
      return initialMetadata;
    }
  }

  async function resolveIndustryEntry(payload = {}) {
    if (payload.industryEntry && typeof payload.industryEntry === "object") return payload.industryEntry;
    const idValue = singleLine(payload.industryEntryId || payload.industryId);
    if (idValue && wikiStore?.readEntryById) {
      const entry = await wikiStore.readEntryById(idValue).catch(() => null);
      if (entry) return entry;
    }
    return {
      id: idValue || (singleLine(payload.industryTitle || payload.industryName) ? hashText(payload.industryTitle || payload.industryName || "", "industry") : ""),
      title: singleLine(payload.industryTitle || payload.industryName)
    };
  }

  async function writeDraft({ source, draft, pipelineItem }) {
    return draftStore.writePaperAnalysisDraft({ source, draft, pipelineItem });
  }

  async function publishDraft({ paper, draft } = {}) {
    return publishPort.publishPaperAnalysisDraft({ paper, draft });
  }

  async function updateStatus(paper, status, patch = {}) {
    Object.assign(paper, transitionPaperStatus(paper, status, patch, { now }));
    await paperStore.upsertPaper(paper);
    return paper;
  }

  async function repairReferencesBeforeQuality(report, { paper, metadata, source, extraSources = [], context = {}, phase = "" } = {}) {
    const repaired = repairPaperAnalysisReferences(report, metadata, source, extraSources);
    if (repaired === report) return report;
    const sourceCount = buildPaperReferenceSources(metadata, source, extraSources)
      .filter((item) => /^https?:\/\//i.test(String(item?.url || "")))
      .length;
    context.reportProgress?.({
      stage: "analysis-debug",
      stageIndex: 3,
      message: "已自动修复论文解读参考来源。",
      detail: `phase=${phase || "unknown"}; formalSources=${sourceCount}; before=${String(report || "").length}; after=${repaired.length}`
    });
    await audit.record("industry.paper.references_repaired", {
      paperId: paper?.id || "",
      phase,
      formalSourceCount: sourceCount,
      beforeLength: String(report || "").length,
      afterLength: repaired.length
    });
    return repaired;
  }

  async function failPaper(paper, reason, failedStep = "") {
    if (!paper?.id) {
      return Result.fail(String(reason || "论文解读失败"), {
        status: "failed",
        failedStep,
        retryable: true
      });
    }
    const failureReason = String(reason || "论文解读失败");
    Object.assign(paper, transitionPaperStatus(paper, "failed", {
      failureReason,
      failedStep
    }, { now }));
    await paperStore.upsertPaper(paper);
    await audit.record("industry.paper.failed", { paperId: paper.id, reason: failureReason, failedStep });
    return Result.fail(failureReason, {
      paperId: paper.id,
      status: paper.status,
      attemptStatus: "failed",
      failedStep,
      retryable: true
    });
  }

  return { createPaperAnalysis, isAnalysisReady, retryPaperAnalysis, resumePaperAnalysis, readPaper };
}

module.exports = {
  createPaperWorkflowService,
  createNoopPaperStore,
  buildRetrySourcePayload,
  buildInitialMetadataFromPayload
};
