"use strict";

const { createModelCallBudgetService } = require("../ai/public.js");
const { createRelationModelBudgetContextService } = require("./relation-model-budget-context-service.js");
const { createRelationProjectionModelContextService } = require("./relation-projection-model-context-service.js");
const { createRelationProjectionExecutionService } = require("./relation-projection-execution-service.js");

const { createRelationProjectionService } = require("./relation-projection-service.js");
const { createRelationProjectionWorkerService } = require("./relation-projection-worker-service.js");
const { createRelationQueryService } = require("./relation-query-service.js");
const { createRelationExtractionService } = require("./relation-extraction-service.js");
const { createRelationCandidateReviewService } = require("./relation-candidate-review-service.js");
const { createRelationCandidateAutoReviewService } = require("./relation-candidate-auto-review-service.js");
const { createContentRelationExtractionAiService } = require("./content-relation-extraction-ai-service.js");
const {
  createContentConnectionPlannerAiService
} = require("./content-connection-planner-ai-service.js");
const {
  createContentConnectionCandidateService
} = require("./content-connection-candidate-service.js");
const {
  createContentConnectionPlannerService
} = require("./content-connection-planner-service.js");
const {
  createContentConnectionCanaryService
} = require("./content-connection-canary-service.js");
const {
  createRelationQueryMetricsService
} = require("./relation-query-metrics-service.js");
const { createRelationQualityService } = require("./relation-quality-service.js");
const { createRelationLintSnapshotService } = require("./relation-lint-snapshot-service.js");
const { createRelationLintCommandService } = require("./relation-lint-command-service.js");
const {
  createUsCompanyRelationProjectionQueueService
} = require("./us-company-relation-projection-queue-service.js");

function createContentRelationService({
  prepareRadarRelationBudget,
  postgresWikiStore,
  repository,
  now,
  logger = null,
  config = {},
  getModelConfig,
  fetchImpl,
  appendAuditEvent,
  signalWithTimeout,
  researchGraphService = null
} = {}) {
  if (!repository) throw new Error("content relation repository is required");
  const projectionService = createRelationProjectionService({ postgresWikiStore, repository, now });
  const queryMetrics = createRelationQueryMetricsService();
  const queryService = createRelationQueryService({ repository, metrics: queryMetrics });
  const qualityService = createRelationQualityService({ repository, postgresWikiStore });
  const lintSnapshotService = createRelationLintSnapshotService({ repository });
  const lintCommandService = createRelationLintCommandService({ repository, now });
  const aiService = createContentRelationExtractionAiService({
    getModelConfig,
    fetchImpl,
    appendAuditEvent,
    signalWithTimeout
  });
  const extractionService = createRelationExtractionService({
    postgresWikiStore,
    repository,
    aiService,
    enabled: config.aiExtractionEnabled === true,
    now
  });
  const connectionCandidateService = createContentConnectionCandidateService({
    repository,
    postgresWikiStore
  });
  const connectionAiService = createContentConnectionPlannerAiService({
    getModelConfig,
    fetchImpl,
    appendAuditEvent,
    signalWithTimeout,
    timeoutMs: config.connectionPlannerTimeoutMs
  });
  const connectionPlannerService = createContentConnectionPlannerService({
    postgresWikiStore,
    repository,
    candidateService: connectionCandidateService,
    aiService: connectionAiService,
    enabled: config.contentConnectionsEnabled === true,
    now
  });
  const reviewService = createRelationCandidateReviewService({
    repository,
    appendAuditEvent,
    now
  });
  const autoReviewService = createRelationCandidateAutoReviewService({
    repository,
    reviewCandidate: reviewService.reviewCandidate
  });
  const usCompanyProjectionQueueService = createUsCompanyRelationProjectionQueueService({
    repository,
    appendAuditEvent
  });
  const workerService = createRelationProjectionWorkerService({
    repository,
    executionService: createRelationProjectionExecutionService({ repository,
      prepareContext: createRelationProjectionModelContextService({ repository, prepareRadarBudget: prepareRadarRelationBudget,
        prepareLocalBudget: createRelationModelBudgetContextService({ repository, createBudgetService: createModelCallBudgetService,
          policy: config.modelBudget }).prepare }).prepare }),
    workerEnabled: config.workerEnabled === true,
    projectionService,
    extractionService,
    connectionPlannerService,
    autoReviewService,
    researchGraphService,
    usCompanyProjectionQueueService,
    logger,
    aiExtractionEnabled: config.aiExtractionEnabled === true,
    contentConnectionsEnabled: config.contentConnectionsEnabled === true,
    now: () => {
      const value = now?.();
      return value instanceof Date ? value : new Date(value || Date.now());
    }
  });
  const planEntryConnections = (entryId, options = {}) => workerService.enqueueEntryConnections(entryId, {
    actor: options.actor || "内容连接", reason: "manual-content-connections", refreshIncoming: false
  });
  const connectionCanaryService = createContentConnectionCanaryService({
    repository,
    enqueueEntryConnections: planEntryConnections,
    appendAuditEvent,
    now
  });
  const setSourceStatus = (sourceId, status) => repository.setSourceEvidenceStatus(sourceId, status);
  return {
    isEnabled: projectionService.isEnabled,
    isWorkerEnabled: () => config.workerEnabled === true,
    isReconciliationEnabled: () => config.reconciliationEnabled === true,
    previewEntry: projectionService.previewEntry,
    projectEntry: projectionService.projectEntry,
    projectUsCompany: projectionService.projectUsCompany,
    extractEntry: workerService.enqueueEntryExtraction,
    planEntryConnections,
    previewConnectionCanary: connectionCanaryService.preview,
    runConnectionCanary: connectionCanaryService.execute,
    retractEntry: projectionService.retractEntry,
    retractUsCompany: projectionService.retractUsCompany,
    getEntityRelations: queryService.getEntityRelations,
    getEntityGraph: queryService.getEntityGraph,
    getQueryMetrics: queryMetrics.snapshot,
    getQualitySnapshot: qualityService.inspect,
    readLintRelationSnapshot: lintSnapshotService.readSnapshot,
    executeLintRelationCommand: lintCommandService.executeLintRelationCommand,
    listProjectionTasks: repository.readRecentProjectionTasks,
    findReportEntriesByConcept: queryService.findReportEntriesByConcept,
    listCandidates: reviewService.listCandidates,
    reviewCandidate: reviewService.reviewCandidate,
    autoReviewCandidates: autoReviewService.reviewPending,
    enqueueEntry: workerService.enqueueEntry,
    enqueueEntryConnections: workerService.enqueueEntryConnections,
    enqueueUsCompany: workerService.enqueueUsCompany,
    reconcile: workerService.reconcile,
    runWorkerOnce: workerService.runOnce,
    listEntryIds: repository.listEntryIds,
    invalidateSource: (sourceId) => setSourceStatus(sourceId, "invalid"),
    restoreSource: (sourceId) => setSourceStatus(sourceId, "active")
  };
}

module.exports = { createContentRelationService };
