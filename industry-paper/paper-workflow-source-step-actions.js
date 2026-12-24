"use strict";

const { mergeMetadata } = require("./paper-metadata-service.js");
const { createPaperCheckpointContext } = require("./paper-checkpoint-context-service.js");
const { nowIso, singleLine } = require("./paper-utils.js");
const { transitionPaperStatus } = require("./paper-state-machine.js");
const { preferParsedPdfTitle } = require("./paper-workflow-utils.js");

function createPaperSourceStepActions(deps = {}) {
  return {
    submit: createSubmitAction(deps),
    fetch: createFetchAction(deps),
    parse: createParseAction(deps),
    metadata: createMetadataAction(deps)
  };
}

function createSubmitAction({
  resolveIndustryEntry,
  paperStore,
  now,
  id,
  audit
}) {
  return async function submit(workflowContext = {}) {
    const payload = workflowContext.payload || {};
    const startedAt = nowIso(now);
    const paperId = payload.paperId || id("paper");
    const industryEntry = await resolveIndustryEntry(payload);
    const paper = buildSubmittedPaper({
      existing: workflowContext.paper,
      payload,
      paperId,
      industryEntry,
      startedAt
    });
    await paperStore.upsertPaper(paper);
    const jobContext = createPaperCheckpointContext({
      context: workflowContext.jobContext,
      paper,
      persistPaper: (nextPaper) => paperStore.upsertPaper(nextPaper)
    });
    workflowContext.jobContext?.reportProgress?.({
      stage: "submitted",
      stageIndex: 0,
      message: "论文解读任务已创建。",
      detail: paperId
    });
    await audit.record("industry.paper.submitted", {
      paperId,
      industryEntryId: paper.industryEntryId,
      actor: payload.actor || payload.uploader || ""
    });
    return { ...workflowContext, paper, industryEntry, jobContext };
  };
}

function buildSubmittedPaper({ existing = null, payload = {}, paperId = "", industryEntry = {}, startedAt = "" } = {}) {
  const canResume = existing?.id === paperId;
  const existingData = canResume && existing.data && typeof existing.data === "object" ? existing.data : {};
  const submitted = {
    ...(canResume ? existing : {}),
    id: paperId,
    industryEntryId: industryEntry.id || (canResume ? existing.industryEntryId : "") || "",
    finalEntryId: canResume ? existing.finalEntryId || "" : "",
    title: singleLine(payload.title) || (canResume ? existing.title : "") || "",
    status: canResume ? existing.status : "submitted",
    failureReason: canResume ? existing.failureReason || "" : "",
    data: {
      ...existingData,
      userFocus: payload.userFocus || existingData.userFocus || "",
      submitter: payload.actor || payload.uploader || existingData.submitter || ""
    },
    createdAt: canResume ? existing.createdAt || startedAt : startedAt,
    updatedAt: startedAt
  };
  return transitionPaperStatus(submitted, "submitted", {}, { now: () => startedAt });
}

function createFetchAction({
  readEarlyCitationMetadata,
  acquirePaperPdf,
  updateStatus,
  paperStore,
  stopWithFailure,
  now,
  id
}) {
  return async function fetch(workflowContext = {}) {
    const { payload = {}, paper } = workflowContext;
    await updateStatus(paper, "fetching");
    workflowContext.jobContext?.reportProgress?.({
      stage: "fetching",
      stageIndex: 1,
      message: "正在获取论文 PDF。",
      detail: payload.url || payload.filename || paper.id
    });
    const earlyMetadata = await readEarlyCitationMetadata(payload, workflowContext.jobContext);
    const acquired = await acquirePaperPdf(payload, workflowContext.jobContext);
    if (!acquired.ok) return stopWithFailure(workflowContext, acquired.error, "paper-fetch");
    const paperSource = {
      id: id("paper_source"),
      paperId: paper.id,
      sourceType: acquired.sourceType,
      originalUrl: acquired.originalUrl || payload.url || "",
      resolvedUrl: acquired.resolvedUrl || "",
      pdfRef: acquired.pdfRef || acquired.stagedPath || "",
      parsedTextRef: "",
      fileBytes: acquired.size || 0,
      pageCount: 0,
      data: { filename: acquired.filename, mime: acquired.mime },
      createdAt: nowIso(now),
      updatedAt: nowIso(now)
    };
    await paperStore.upsertPaperSource(paperSource);
    workflowContext.jobContext?.reportProgress?.({
      stage: "fetched",
      stageIndex: 1,
      message: "论文 PDF 已归档。",
      detail: acquired.filename || acquired.pdfRef
    });
    await updateStatus(paper, "fetched");
    return { ...workflowContext, earlyMetadata, acquired, paperSource };
  };
}

function createParseAction({
  parserService,
  paperStore,
  updateStatus,
  stopWithFailure,
  now
}) {
  return async function parse(workflowContext = {}) {
    const { payload = {}, paper, acquired, earlyMetadata = {}, paperSource } = workflowContext;
    await updateStatus(paper, "parsing");
    const parsed = await parserService.parsePdf({
      ...acquired,
      title: payload.title,
      authors: payload.authors,
      institutions: payload.institutions,
      publicationYear: payload.publicationYear,
      doi: payload.doi || earlyMetadata.doi,
      arxivId: payload.arxivId || earlyMetadata.arxivId,
      originalUrl: acquired.originalUrl || payload.url || ""
    });
    if (!parsed.ok) return stopWithFailure(workflowContext, parsed.error, "paper-parse");
    workflowContext.jobContext?.reportProgress?.({
      stage: "parsed",
      stageIndex: 2,
      message: "论文 PDF 已解析。",
      detail: `正文长度：${parsed.text.length}`
    });
    await paperStore.upsertPaperSource({
      ...paperSource,
      pageCount: parsed.pageCount || parsed.pages?.length || 0,
      data: {
        ...(paperSource.data || {}),
        parseEngine: parsed.engine || "",
        textPreview: parsed.textPreview || ""
      },
      updatedAt: nowIso(now)
    });
    await updateStatus(paper, "parsed", { title: parsed.metadata.title || paper.title });
    return { ...workflowContext, parsed };
  };
}

function createMetadataAction({ metadataService, updateStatus }) {
  return async function metadata(workflowContext = {}) {
    const { paper, parsed, earlyMetadata = {} } = workflowContext;
    const parsedMetadata = mergeMetadata(earlyMetadata, parsed.metadata);
    const enriched = await metadataService.enrich(parsedMetadata);
    const metadataValue = preferParsedPdfTitle(
      enriched.ok ? enriched.metadata : parsedMetadata,
      parsed
    );
    await updateStatus(paper, "parsed", {
      title: metadataValue.title || paper.title,
      authors: metadataValue.authors || [],
      institutions: metadataValue.institutions || [],
      publicationYear: metadataValue.publicationYear || "",
      doi: metadataValue.doi || "",
      arxivId: metadataValue.arxivId || "",
      venue: metadataValue.venue || "",
      citationCount: metadataValue.citationCount || 0,
      citationSource: metadataValue.citationSource || ""
    });
    return { ...workflowContext, enriched, metadata: metadataValue };
  };
}

module.exports = {
  createPaperSourceStepActions,
  buildSubmittedPaper
};
