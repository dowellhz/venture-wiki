"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { createEntryDraftStorePort, createEntryPublishPort } = require("../entry/public.js");
const { singleLine } = require("../shared/document-analysis-utils.js");
const { createProspectusAutoPublishService } = require("./prospectus-auto-publish-service.js");
const { createProspectusRepairObservability } = require("./prospectus-repair-observability-service.js");
const { createProspectusStorePort, createNoopProspectusStore } = require("./prospectus-store-port.js");
const { runProspectusWorkflow } = require("./prospectus-workflow-pipeline.js");
const { createProspectusWorkflowArtifactStore } = require("./prospectus-workflow-artifact-store.js");
const {
  createProspectusWorkflowCheckpointService
} = require("./prospectus-workflow-checkpoint-service.js");
const {
  createProspectusWorkflowActions,
  normalizeAnalysisResume,
  mergeFactAuditIntoQuality
} = require("./prospectus-workflow-actions.js");

function createProspectusWorkflowService({
  acquisitionService,
  parserService,
  analysisService,
  prospectusStore = createNoopProspectusStore(),
  draftStore = null,
  publishPort = null,
  wikiStore = null,
  approveDraft = null,
  appendAuditEvent = async () => {},
  workflowArtifactStore = null,
  modelRevision = "configured",
  now = () => new Date().toISOString(),
  id = (prefix) => `${prefix}_${Date.now().toString(36)}`
} = {}) {
  const resolvedProspectusStore = createProspectusStorePort(prospectusStore, { fallback: createNoopProspectusStore() });
  const audit = createAuditRecorder(appendAuditEvent);
  const resolvedPublishPort = publishPort || createEntryPublishPort({ approveDraft });
  const actions = createProspectusWorkflowActions({
    acquisitionService,
    parserService,
    analysisService,
    prospectusStore: resolvedProspectusStore,
    draftStore: draftStore || createEntryDraftStorePort(wikiStore),
    audit,
    repairObservability: createProspectusRepairObservability({ audit }),
    autoPublishService: createProspectusAutoPublishService({
      publishPort: resolvedPublishPort,
      prospectusStore: resolvedProspectusStore,
      audit,
      now
    }),
    now,
    id
  });

  async function createProspectusAnalysis(payload = {}, jobContext = {}) {
    const resolvedPayload = payload.prospectusId ? payload : { ...payload, prospectusId: id("prospectus") };
    const workflowCheckpoint = createProspectusWorkflowCheckpointService({
      context: jobContext,
      artifactStore: workflowArtifactStore || (
        typeof jobContext?.checkpoint === "function" ? createProspectusWorkflowArtifactStore() : null
      ),
      prospectusId: resolvedPayload.prospectusId,
      payload: resolvedPayload,
      modelRevision,
      now
    });
    return runProspectusWorkflow(buildInitialContext(resolvedPayload, jobContext, actions, workflowCheckpoint));
  }

  async function retryProspectusAnalysis(prospectusId, payload = {}, context = {}) {
    const existing = await resolvedProspectusStore.readProspectusById?.(prospectusId);
    if (!existing) return Result.fail("招股书解读任务不存在");
    const sources = await resolvedProspectusStore.listProspectusSources?.(prospectusId).catch(() => []);
    const previous = (sources || []).find((source) => source.pdfRef || source.originalUrl || source.resolvedUrl);
    return createProspectusAnalysis({
      ...buildRetryPayload(previous),
      ...payload,
      prospectusId,
      companyName: payload.companyName || existing.companyName,
      companyEntryId: payload.companyEntryId || existing.companyEntryId,
      documentVersion: payload.documentVersion || existing.data?.submittedDocumentVersion || "",
      filingDate: payload.filingDate || existing.data?.submittedFilingDate || "",
      preservedData: existing.data || {},
      finalEntryId: existing.finalEntryId || "",
      createdAt: existing.createdAt || ""
    }, context);
  }

  async function resumeProspectusAnalysis(prospectusId, payload = {}, context = {}) {
    const existing = await resolvedProspectusStore.readProspectusById?.(prospectusId);
    if (existing) return retryProspectusAnalysis(prospectusId, payload, context);
    return createProspectusAnalysis({ ...payload, prospectusId }, context);
  }

  async function readProspectus(prospectusId) {
    const prospectus = await resolvedProspectusStore.readProspectusById?.(prospectusId);
    if (!prospectus) return Result.fail("招股书解读任务不存在");
    const sources = await resolvedProspectusStore.listProspectusSources?.(prospectusId).catch(() => []);
    const researchDossier = await resolvedProspectusStore.readProspectusResearchBundle?.(prospectusId).catch(() => null);
    return Result.ok({ prospectus, sources: sources || [], researchDossier: researchDossier || prospectus.data?.researchDossier || null });
  }

  return { createProspectusAnalysis, retryProspectusAnalysis, resumeProspectusAnalysis, readProspectus };
}

function buildInitialContext(payload, jobContext, actions, workflowCheckpoint = null) {
  return {
    payload,
    jobContext,
    actions,
    workflowCheckpoint,
    prospectus: null,
    acquired: null,
    prospectusSource: null,
    parsed: null,
    analysisResult: null,
    analysisReport: "",
    quality: null,
    finalResult: null,
    shouldStop: false
  };
}

function buildRetryPayload(source = null) {
  if (!source) return {};
  const url = singleLine(source.originalUrl || source.resolvedUrl);
  if (url) return { sourceType: "url", url };
  return source.pdfRef ? { sourceType: "upload", stagedPath: source.pdfRef, filename: source.data?.filename || "prospectus.pdf" } : {};
}

module.exports = {
  createProspectusWorkflowService,
  normalizeAnalysisResume,
  mergeFactAuditIntoQuality
};
