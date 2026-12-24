"use strict";

const { Result } = require("../shared/result.js");
const { hashDocumentValue, singleLine, nowIso } = require("../shared/document-analysis-utils.js");
const {
  buildProspectusAnalysisDraft,
  buildProspectusSourceRecord,
  buildProspectusPipelineItem
} = require("./prospectus-analysis-report-builder.js");
const {
  inspectAndRemediateProspectusAnalysis
} = require("./prospectus-analysis-remediation-workflow.js");
const {
  prepareProspectusAnalysisEvidence,
  reportProspectusContractAssemblyProgress
} = require("./prospectus-report-contract-service.js");
const { assessProspectusReviewDisposition } = require("./prospectus-review-disposition-service.js");
const { reportProspectusQualityProgress: reportQualityProgress } = require("./prospectus-quality-progress-service.js");
const { buildProspectusQualityMetrics } = require("./prospectus-quality-metrics-service.js");
const {
  normalizeAnalysisResume,
  mergeFactAuditIntoQuality
} = require("./prospectus-workflow-analysis-state.js");
const { normalizeProspectusMarketCode } = require("./prospectus-market-service.js");

function createProspectusWorkflowActions(runtime = {}) {
  return {
    submit: (context) => submitProspectus(runtime, context),
    fetch: (context) => fetchProspectus(runtime, context),
    parse: (context) => parseProspectus(runtime, context),
    analysis: (context) => analyzeProspectus(runtime, context),
    quality: (context) => checkProspectusQuality(runtime, context),
    persist: (context) => persistProspectus(runtime, context),
    publish: (context) => runtime.autoPublishService.publishProspectusDraft(context),
    fail: (context, reason, step) => stopProspectus(runtime, context, reason, step)
  };
}

async function submitProspectus(runtime, context) {
  const payload = context.payload || {};
  const companyName = singleLine(payload.companyName || payload.title);
  const timestamp = nowIso(runtime.now);
  const prospectus = {
    id: payload.prospectusId || runtime.id("prospectus"),
    companyEntryId: singleLine(payload.companyEntryId),
    finalEntryId: singleLine(payload.finalEntryId),
    companyName,
    market: normalizeProspectusMarketCode(payload.market),
    documentVersion: singleLine(payload.documentVersion),
    filingDate: singleLine(payload.filingDate),
    status: "submitted",
    failureReason: "",
    data: {
      ...(payload.preservedData || {}),
      userFocus: payload.userFocus || "",
      submitter: payload.actor || payload.uploader || "",
      submittedDocumentVersion: singleLine(payload.documentVersion),
      submittedFilingDate: singleLine(payload.filingDate),
      analysisAsOf: payload.analysisAsOf || timestamp.slice(0, 10)
    },
    createdAt: payload.createdAt || timestamp,
    updatedAt: timestamp
  };
  await runtime.prospectusStore.upsertProspectus(prospectus);
  context.jobContext?.reportProgress?.({
    stage: "submitted",
    stageIndex: 0,
    message: "IPO 招股书解读任务已创建。",
    detail: companyName ? prospectus.id : `${prospectus.id}；公司名称将在 PDF 解析后自动识别。`
  });
  await runtime.audit.record("industry.prospectus.submitted", { prospectusId: prospectus.id, companyName, actor: prospectus.data.submitter });
  return { ...context, prospectus };
}

async function fetchProspectus(runtime, context) {
  const { payload = {}, prospectus } = context;
  await updateProspectusStatus(runtime, prospectus, "fetching");
  context.jobContext?.reportProgress?.({ stage: "fetching", stageIndex: 1, message: "正在获取并归档 IPO 招股书 PDF。", detail: payload.url || payload.filename || prospectus.id });
  const acquired = await acquireProspectusPdf(runtime, payload, context.jobContext);
  if (!acquired.ok) return stopProspectus(runtime, context, acquired.error, "prospectus-fetch");
  const prospectusSource = buildAcquiredSource(runtime, prospectus, payload, acquired);
  await runtime.prospectusStore.upsertProspectusSource(prospectusSource);
  await updateProspectusStatus(runtime, prospectus, "fetched");
  return { ...context, acquired, prospectusSource };
}

function buildAcquiredSource(runtime, prospectus, payload, acquired) {
  const timestamp = nowIso(runtime.now);
  const sourceIdentity = acquired.pdfRef || acquired.stagedPath || acquired.resolvedUrl || acquired.originalUrl || payload.url || acquired.filename;
  return {
    id: hashDocumentValue(`${prospectus.id}:${sourceIdentity}`, "prospectus_source"),
    prospectusId: prospectus.id,
    sourceType: acquired.sourceType,
    originalUrl: acquired.originalUrl || payload.url || "",
    resolvedUrl: acquired.resolvedUrl || "",
    pdfRef: acquired.pdfRef || acquired.stagedPath || "",
    parsedTextRef: "",
    fileBytes: acquired.size || 0,
    pageCount: 0,
    extractionQuality: {},
    data: { filename: acquired.filename, mime: acquired.mime },
    createdAt: timestamp,
    updatedAt: timestamp
  };
}

async function parseProspectus(runtime, context) {
  const { payload = {}, prospectus, acquired, prospectusSource } = context;
  await updateProspectusStatus(runtime, prospectus, "parsing");
  context.jobContext?.reportProgress?.({ stage: "parsing", stageIndex: 2, message: "正在解析招股书分页、表格和文本质量。", detail: acquired.filename || "prospectus.pdf" });
  const parsed = await runtime.parserService.parseProspectus({
    ...acquired,
    prospectusId: prospectus.id,
    companyName: prospectus.companyName,
    market: payload.market || prospectus.market,
    documentVersion: payload.documentVersion,
    filingDate: payload.filingDate,
    analysisAsOf: payload.analysisAsOf || prospectus.data.analysisAsOf,
    originalUrl: acquired.originalUrl || payload.url || ""
  }, context.jobContext);
  if (!parsed.ok) {
    if (parsed.code === "prospectus_company_identity_unresolved" && parsed.text) {
      await persistParsedSource(runtime, prospectusSource, parsed);
    }
    return stopProspectus(runtime, context, parsed.error, "prospectus-parse", {
      extractionQuality: parsed.extractionQuality || {},
      metadata: parsed.metadata || {}
    });
  }
  await persistParsedSource(runtime, prospectusSource, parsed);
  await updateProspectusStatus(runtime, prospectus, "parsed", buildParsedProspectusPatch(prospectus, parsed));
  context.jobContext?.reportProgress?.({ stage: "parsed", stageIndex: 2, message: "招股书解析完成。", detail: `${parsed.pageCount || parsed.pages.length} 页；${parsed.text.length} 字符；${parsed.engine}` });
  return { ...context, parsed };
}

async function persistParsedSource(runtime, prospectusSource, parsed) {
  await runtime.prospectusStore.upsertProspectusSource({
    ...prospectusSource,
    pageCount: parsed.pageCount || parsed.pages?.length || 0,
    extractionQuality: parsed.extractionQuality || {},
    data: {
      ...(prospectusSource.data || {}),
      parseEngine: parsed.engine || "",
      textPreview: parsed.textPreview || "",
      ocr: parsed.ocr || {},
      documentMap: parsed.documentMap || {}
    },
    updatedAt: nowIso(runtime.now)
  });
}

function buildParsedProspectusPatch(prospectus, parsed) {
  return {
    companyName: parsed.metadata.companyName || prospectus.companyName,
    market: parsed.metadata.market || prospectus.market,
    documentVersion: parsed.metadata.documentVersion || prospectus.documentVersion,
    filingDate: parsed.metadata.filingDate || prospectus.filingDate,
    data: { ...(prospectus.data || {}), metadata: parsed.metadata, extractionQuality: parsed.extractionQuality }
  };
}

async function analyzeProspectus(runtime, context) {
  const { payload = {}, prospectus, acquired, parsed } = context;
  await updateProspectusStatus(runtime, prospectus, "analyzing");
  const analysisResult = normalizeAnalysisResume(payload.analysisResume) || await runtime.analysisService.analyzeProspectus({
    prospectusId: prospectus.id,
    metadata: parsed.metadata,
    parsedProspectus: parsed,
    userFocus: payload.userFocus || "",
    researchCheckpoint: prospectus.data?.researchCheckpoint || null
  }, context.jobContext);
  if (!analysisResult.ok) return stopProspectus(runtime, context, analysisResult.error, "prospectus-analysis");
  const evidence = prepareProspectusAnalysisEvidence(analysisResult, acquired);
  reportProspectusContractAssemblyProgress(context.jobContext, evidence.contractAssembly);
  const checked = await inspectAndRemediateProspectusAnalysis(runtime, context, parsed, evidence);
  return { ...context, analysisResult: { ...analysisResult, generation: evidence.generation }, ...checked };
}

async function checkProspectusQuality(runtime, context) {
  const reviewDisposition = assessProspectusReviewDisposition({
    report: context.analysisReport,
    quality: context.quality || {},
    factAudit: context.factAudit || null,
    repairExhausted: true
  });
  const qualityMetrics = buildProspectusQualityMetrics({ generation: context.analysisResult?.generation, contractAssembly: context.contractAssembly, repairAttemptCount: context.repairAttemptCount, repairProducedOutput: context.repairSucceeded, qualityPassed: context.quality?.ok, claimIsolation: context.claimIsolation, reviewDisposition });
  reviewDisposition.qualityMetrics = qualityMetrics;
  await runtime.audit.record("industry.prospectus.quality_decision", {
    jobId: context.jobContext?.jobId || "",
    prospectusId: context.prospectus?.id || "",
    companyName: context.prospectus?.companyName || "",
    reviewStatus: reviewDisposition.status,
    ...qualityMetrics
  });
  if (reviewDisposition.draftable) {
    reportQualityProgress(context, context.quality, {
      phase: reviewDisposition.approvalBlocked ? "draft_blocked" : "ready",
      final: true,
      reviewDisposition
    });
    return { ...context, reviewDisposition, qualityMetrics };
  }
  reportQualityProgress(context, context.quality, { phase: "generation_failed", final: true, reviewDisposition });
  const researchDossier = context.analysisResult?.researchDossier || null;
  return stopProspectus(
    runtime,
    context,
    `招股书解读生成失败：${reviewDisposition.reason}`,
    "prospectus-quality",
    {
      quality: context.quality || null,
      factAudit: context.factAudit || null,
      reviewDisposition,
      researchDossier,
      failedAnalysisReport: String(context.analysisReport || "").slice(0, 40000),
      failedAnalysisReportChars: String(context.analysisReport || "").length
    }
  );
}

async function persistProspectus(runtime, context) {
  const { prospectus, acquired, parsed, analysisResult, analysisReport, quality, factAudit, reviewDisposition, qualityMetrics, prospectusSource } = context;
  const externalSources = [...(analysisResult.externalSources || []), ...(analysisResult.sources || [])];
  const researchDossier = analysisResult.researchDossier || {};
  context.jobContext?.reportProgress?.({
    stage: "prospectus-persist",
    stageIndex: 5,
    status: "running",
    message: "正在写入招股书解读草稿和证据档案。",
    detail: `${externalSources.length} 条外部来源；${researchDossier.evidence?.length || 0} 条结构化证据；${researchDossier.externalInsights?.length || 0} 项外部新增洞察。`,
    monitor: {
      kind: "prospectus",
      activity: "persist",
      externalSourceCount: externalSources.length,
      evidenceCount: researchDossier.evidence?.length || 0,
      externalInsightCount: researchDossier.externalInsights?.length || 0
    }
  });
  const sourceRecord = buildProspectusSourceRecord({ prospectus, source: acquired, parsed, analysisMarkdown: analysisReport, externalSources, researchDossier, factAudit, now: runtime.now, id: runtime.id });
  const draft = buildProspectusAnalysisDraft({
    prospectus,
    source: acquired,
    parsed,
    analysisMarkdown: analysisReport,
    externalSources,
    researchPlan: analysisResult.researchPlan || {},
    researchDossier,
    factAudit,
    quality,
    reviewDisposition,
    qualityMetrics,
    generation: analysisResult.generation || {},
    now: runtime.now,
    id: runtime.id,
    sourceId: sourceRecord.id
  });
  const pipelineItem = buildProspectusPipelineItem({ draft, prospectus, now: runtime.now, id: runtime.id });
  const writeResult = await runtime.draftStore.writeIndustryAnalysisDraft({ source: sourceRecord, draft, pipelineItem });
  if (!writeResult.ok) return stopProspectus(runtime, context, writeResult.error, "prospectus-persist");
  const bundleResult = await persistResearchBundle(runtime, prospectus.id, researchDossier);
  if (bundleResult?.ok === false) return stopProspectus(runtime, context, bundleResult.error, "prospectus-persist");
  await finalizeProspectusRecords(runtime, {
    prospectus,
    prospectusSource,
    parsed,
    sourceRecord,
    draft,
    quality,
    factAudit,
    reviewDisposition,
    qualityMetrics,
    researchDossier,
    generation: analysisResult.generation || {},
    jobContext: context.jobContext
  });
  context.jobContext?.reportProgress?.({
    stage: "prospectus-persist",
    stageIndex: 5,
    status: "success",
    message: reviewDisposition?.approvalBlocked ? "招股书解读已保存为发布阻断草稿。" : "招股书解读草稿已写入，准备自动发布。",
    detail: `${draft.title}；草稿 ${draft.id}${reviewDisposition?.approvalBlocked ? `；${reviewDisposition.reason}` : ""}`,
    monitor: { kind: "prospectus", activity: "persist", draftId: draft.id, reviewStatus: reviewDisposition?.status || "ready", approvalBlocked: Boolean(reviewDisposition?.approvalBlocked) }
  });
  return buildPersistedContext(context, { prospectus, sourceRecord, draft, pipelineItem, quality, reviewDisposition });
}

async function persistResearchBundle(runtime, prospectusId, researchDossier) {
  if (!researchDossier.version || !runtime.prospectusStore.replaceProspectusResearchBundle) return null;
  return runtime.prospectusStore.replaceProspectusResearchBundle(prospectusId, researchDossier);
}

async function finalizeProspectusRecords(runtime, values) {
  const { prospectus, prospectusSource, parsed, sourceRecord, draft, quality, factAudit, reviewDisposition, qualityMetrics, researchDossier, generation } = values;
  await runtime.prospectusStore.upsertProspectusSource({
    ...prospectusSource,
    parsedTextRef: `wiki_source:${sourceRecord.id}:parsedText`,
    pageCount: parsed.pageCount || parsed.pages?.length || 0,
    extractionQuality: parsed.extractionQuality || {},
    data: { ...(prospectusSource.data || {}), sourceRecordId: sourceRecord.id, parseEngine: parsed.engine || "" },
    updatedAt: nowIso(runtime.now)
  });
  await updateProspectusStatus(runtime, prospectus, "draft", {
    data: { ...(prospectus.data || {}), draftId: draft.id, sourceId: sourceRecord.id, quality, factAudit, reviewDisposition, qualityMetrics, researchDossier, generation }
  });
  await runtime.audit.record("industry.prospectus.complete", {
    jobId: values.jobContext?.jobId || "",
    prospectusId: prospectus.id,
    draftId: draft.id,
    companyName: prospectus.companyName,
    stance: quality.stance || "",
    reviewStatus: reviewDisposition?.status || "ready",
    approvalBlocked: Boolean(reviewDisposition?.approvalBlocked),
    qualityMetrics,
    reportLength: draft.companyIntro.length,
    completedAt: nowIso(runtime.now)
  });
}

function buildPersistedContext(context, { sourceRecord, draft, pipelineItem }) {
  return {
    ...context,
    sourceRecord,
    draft,
    pipelineItem
  };
}

async function acquireProspectusPdf(runtime, payload, context) {
  const url = singleLine(payload.url);
  if (url && runtime.prospectusStore.findReusableProspectusSourceByUrl) {
    const cached = await runtime.prospectusStore.findReusableProspectusSourceByUrl([url]).catch(() => null);
    if (cached?.pdfRef) {
      const result = await runtime.acquisitionService.acquire({ sourceType: "upload", stagedPath: cached.pdfRef, filename: cached.data?.filename || "prospectus.pdf" }, context);
      if (result.ok) return Result.ok({ ...result, sourceType: "cached_pdf", originalUrl: cached.originalUrl || url, resolvedUrl: cached.resolvedUrl || "" });
    }
  }
  return runtime.acquisitionService.acquire(payload, context);
}

async function updateProspectusStatus(runtime, prospectus, status, patch = {}) {
  Object.assign(prospectus, patch, { status, failureReason: status === "failed" ? (patch.failureReason || prospectus.failureReason || "") : "", updatedAt: nowIso(runtime.now) });
  await runtime.prospectusStore.upsertProspectus(prospectus);
}

async function stopProspectus(runtime, context, reason, failedStep, dataPatch = {}) {
  context.jobContext?.reportProgress?.({
    stage: failedStep || "prospectus-failed",
    stageIndex: 5,
    status: "failed",
    message: "招股书解读流程停止。",
    detail: String(reason || "招股书解读失败"),
    monitor: { kind: "prospectus", activity: "failure", failedStep: failedStep || "" }
  });
  if (context.prospectus) {
    await updateProspectusStatus(runtime, context.prospectus, "failed", {
      failureReason: String(reason || "招股书解读失败"),
      data: { ...(context.prospectus.data || {}), ...dataPatch, failedStep }
    });
    await runtime.audit.record("industry.prospectus.failed", {
      jobId: context.jobContext?.jobId || "",
      prospectusId: context.prospectus.id,
      companyName: context.prospectus.companyName,
      failedStep,
      reason: String(reason || "")
    });
  }
  return {
    ...context,
    shouldStop: true,
    failedStep,
    finalResult: Result.fail(reason || "招股书解读失败", { prospectusId: context.prospectus?.id || "", status: "failed", failedStep })
  };
}

module.exports = {
  createProspectusWorkflowActions,
  normalizeAnalysisResume,
  mergeFactAuditIntoQuality
};
