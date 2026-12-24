"use strict";

const { getRuntimeEnvValue, getModelConfig, getPresentationRendererConfig } = require("../shared/runtime-config.js");
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const { createEntryPdfBundleReader } = require("../report/entry-pdf-bundle-reader.js");
const { createEntryPresentationService } = require("../report/pptx/entry-presentation-service.js");
const { createEntryPresentationRenderer } = require("../report/pptx/entry-presentation-renderer.js");
const { createEntryPresentationAiPlanService } = require("../report/pptx/entry-presentation-ai-plan-service.js");
const { createEntryPresentationPresentonRenderer } = require("../report/pptx/entry-presentation-presenton-renderer.js");
const {
  createPresentationQualityGateService,
  describePresentationQualityFailure
} = require("../report/pptx/presentation-quality-gate-service.js");
const {
  createPresentationModule
} = require("../presentation/index.js");
const { createEntryPresentationJobService } = require("../report/pptx/entry-presentation-job-service.js");
const {
  createEntryPresentationReconciliationService
} = require("../report/pptx/entry-presentation-reconciliation-service.js");
const { createPresentationArtifactStore } = require("../storage/presentation/presentation-artifact-store.js");
const { createPresentationMetadataStore } = require("../storage/presentation/presentation-metadata-store.js");
const { createEntryPresentationRepository } = require("../storage/presentation/entry-presentation-repository.js");

function createEntryPresentationWorkerRuntime({ coreRuntime, dataDir, env = process.env } = {}) {
  const { appendAuditEvent, lifecycle, postgresWikiStore } = coreRuntime;
  const structuredJsonModelService = createStructuredJsonModelService({
    readRuntimeEnv: getRuntimeEnvValue,
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout: lifecycle.signalWithTimeout
  });
  const postgresBundleReader = createEntryPdfBundleReader({ postgresWikiStore });
  const readEntryPdfBundle = async (entryId) => {
    if (postgresWikiStore.isEnabled?.()) return postgresBundleReader.readEntryPdfBundle(entryId);
    const state = await coreRuntime.stateStore.readState();
    return {
      entry: (state.entries || []).find((item) => item.id === entryId) || null,
      state
    };
  };
  const artifactStore = createPresentationArtifactStore({ dataDir });
  const repository = createEntryPresentationRepository({
    postgresStore: postgresWikiStore,
    localStore: createPresentationMetadataStore({ dataDir, readState: coreRuntime.stateStore.readState })
  });
  const fallbackRenderer = createEntryPresentationRenderer();
  const presentationModule = createPresentationModule({
    primaryRenderer: createEntryPresentationPresentonRenderer({
      config: getPresentationRendererConfig(env).presenton,
      appendAuditEvent
    }),
    fallbackRenderer,
    primaryName: "presenton",
    fallbackName: "pptxgenjs",
    describeFallback: ({ error }) => `Presenton 自动回退：${error}`,
    qualityGate: createPresentationQualityGateService(),
    describeQualityFailure: describePresentationQualityFailure
  });
  const entryPresentationService = createEntryPresentationService({
    readEntryPresentationBundle: readEntryPdfBundle,
    generationService: presentationModule,
    aiPlanService: createEntryPresentationAiPlanService({
      structuredJsonModelService,
      appendAuditEvent,
      now: coreRuntime.now
    }),
    now: () => new Date(coreRuntime.now())
  });
  const jobService = createEntryPresentationJobService({
    repository,
    artifactStore,
    readEntryPresentationBundle: readEntryPdfBundle,
    enqueuePersistedJob: lifecycle.enqueue,
    appendAuditEvent,
    now: coreRuntime.now
  });
  const reconciliationService = createEntryPresentationReconciliationService({
    repository,
    jobService,
    appendAuditEvent
  });
  return {
    appendAuditEvent,
    artifactStore,
    entryPresentationService,
    jobService,
    presentationModule,
    readEntryPresentationBundle: readEntryPdfBundle,
    reconciliationService,
    repository
  };
}

module.exports = { createEntryPresentationWorkerRuntime };
