"use strict";

const { CONTROL_PLANE_MODULE_CAPABILITIES } = require("../control-plane/module.js");
const { createCache } = require("../shared/cache.js");
const {
  createOperationRunProjectionService
} = require("../operations/operation-run-projection-service.js");
const {
  createOperationRunCommandService
} = require("../operations/operation-run-command-service.js");
const { readSystemStatus } = require("../operations/system-status-reader.js");
const {
  createMaintenanceEvidenceProjectionService
} = require("../operations/maintenance-evidence-projection-service.js");
const {
  createTokenUsageProjectionService
} = require("../operations/token-usage-projection-service.js");
const { createReviewInboxService } = require("../review-inbox/review-inbox-service.js");
const {
  getDraftReviewRetentionConfig,
  getFinancingRadarDraftPublicationConfig
} = require("../shared/runtime-config.js");

function createServerControlPlaneCapabilities({ container } = {}) {
  let runtime = null;
  const maintenanceEvidence = createMaintenanceEvidenceProjectionService({
    repository: container.get("postgresWikiStore")
  });
  const tokenUsage = createTokenUsageProjectionService({
    repository: container.get("postgresWikiStore"),
    readAuditEvents: (...args) => container.get("stateStore").readAuditEvents(...args)
  });
  const reviewInbox = createReviewInboxService({
    readDrafts: async () => {
      const result = await execute("query", "entry.review-drafts.list");
      return Array.isArray(result) ? result : [];
    },
    readPersonDuplicateReviews: async () => {
      const result = await execute("query", "person.duplicate-review.pending");
      return Array.isArray(result?.reviewQueue) ? result.reviewQueue : [];
    },
    getDraftPublicationFreshnessConfig: () => ({
      financingRadarPublicationMaxAgeDays: getFinancingRadarDraftPublicationConfig().maxAgeDays
    }),
    getDraftReviewRetentionConfig
  });
  const runtimeConfigQuery = Object.freeze({
    readModelConfig: (...args) => container.get("controlPlaneRuntimeConfigQueryPort").readModelConfig(...args),
    readRuntimeConfig: (...args) => container.get("controlPlaneRuntimeConfigQueryPort").readRuntimeConfig(...args),
    readConsistency: (...args) => container.get("controlPlaneRuntimeConfigQueryPort").readConsistency(...args)
  });
  const runtimeConfigAdmin = Object.freeze({
    updateConfig: (...args) => container.get("controlPlaneRuntimeConfigCommandPort").updateConfig(...args),
    testModel: (...args) => container.get("controlPlaneRuntimeConfigCommandPort").testModel(...args),
    testWebSearch: (...args) => container.get("controlPlaneRuntimeConfigCommandPort").testWebSearch(...args),
    testChromiumSearch: (...args) => container.get("controlPlaneRuntimeConfigCommandPort").testChromiumSearch(...args),
    readChromiumSearchStatus: (...args) => container.get("controlPlaneRuntimeConfigCommandPort").readChromiumSearchStatus(...args),
    probeChromiumSearch: (...args) => container.get("controlPlaneRuntimeConfigCommandPort").probeChromiumSearch(...args),
    testOpenDeepResearch: (...args) => container.get("controlPlaneRuntimeConfigCommandPort").testOpenDeepResearch(...args)
  });
  const execute = (kind, name, message = {}) => container.get("applicationModuleCatalog").executeContract({
    kind,
    name,
    version: 1,
    message
  });
  const getRuntime = () => {
    if (runtime) return runtime;
    const readJobStatus = (message) => execute("query", "workflow.job.status", message);
    const projection = createOperationRunProjectionService({
      readJobStatus,
      readLintStatus: (message) => execute("query", "automation.wiki-lint.status", message),
      readRadarStatus: (message) => execute("query", "automation.cn-radar.status", message),
      readUsCompanyRadarRuns: (limit) => execute("query", "us-company.radar.runs", { limit }),
      readBatchIngestStatus: (limit) => execute("query", "content-generation.batch.recent", { limit }),
      readRelationTasks: (message) => execute("query", "retrieval.relation.projection-tasks", message),
      sourceCache: createCache({ ttlMs: 1000, maxSize: 32, name: "operation-run-projection" })
    });
    const commands = createOperationRunCommandService({
      readJobStatus,
      cancelJob: (message) => execute("command", "workflow.job.cancel", message)
    });
    runtime = Object.freeze({
      listRuns: projection.listRuns,
      getRun: projection.getRun,
      cancelRun: async (id, context) => {
        const result = await commands.cancelRun(id, context);
        if (result?.ok !== false) projection.invalidate();
        return result;
      }
    });
    return runtime;
  };
  return {
    [CONTROL_PLANE_MODULE_CAPABILITIES.STATUS_READER]: readSystemStatus,
    [CONTROL_PLANE_MODULE_CAPABILITIES.MAINTENANCE_EVIDENCE]: maintenanceEvidence,
    [CONTROL_PLANE_MODULE_CAPABILITIES.RUNTIME_CONFIG_ADMIN]: runtimeConfigAdmin,
    [CONTROL_PLANE_MODULE_CAPABILITIES.RUNTIME_CONFIG_QUERY]: runtimeConfigQuery,
    [CONTROL_PLANE_MODULE_CAPABILITIES.REVIEW_INBOX]: reviewInbox,
    [CONTROL_PLANE_MODULE_CAPABILITIES.TOKEN_USAGE]: tokenUsage,
    [CONTROL_PLANE_MODULE_CAPABILITIES.OPERATION_RUNS]: Object.freeze({
      listRuns: (...args) => getRuntime().listRuns(...args),
      getRun: (...args) => getRuntime().getRun(...args),
      cancelRun: (...args) => getRuntime().cancelRun(...args)
    })
  };
}

module.exports = { createServerControlPlaneCapabilities };
