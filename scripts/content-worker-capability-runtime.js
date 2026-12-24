"use strict";

const {
  createEntryPresentationWorkerRuntime
} = require("./entry-presentation-worker-runtime.js");
const {
  createEntryPresentationWorkerService
} = require("../report/pptx/entry-presentation-worker-service.js");
const {
  extendIndustryDocumentWorkerRuntime
} = require("./industry-document-worker-runtime.js");
const {
  createIndustryDocumentWorkerService
} = require("../industry-document/industry-document-worker-service.js");
const {
  createPaperAnalysisReconciliationService
} = require("../industry-paper/paper-analysis-reconciliation-service.js");

function createContentWorkerCapabilityRuntime({
  selection,
  coreRuntime,
  dataDir,
  loadRuntime,
  readPositiveIntEnv,
  log = () => {},
  reportError = () => {},
  factories = {}
} = {}) {
  const createPresentationRuntime = factories.createPresentationRuntime
    || createEntryPresentationWorkerRuntime;
  const createPresentationWorker = factories.createPresentationWorker
    || createEntryPresentationWorkerService;
  const extendIndustryRuntime = factories.extendIndustryRuntime
    || extendIndustryDocumentWorkerRuntime;
  const createIndustryWorker = factories.createIndustryWorker
    || createIndustryDocumentWorkerService;
  const createPaperReconciliation = factories.createPaperReconciliation
    || createPaperAnalysisReconciliationService;
  let presentationRuntime = null;
  let industryRuntimePromise = null;

  const presentationWorker = selection?.capabilities?.entryPresentation
    ? createPresentationWorker({
        lifecycle: coreRuntime.lifecycle,
        persistentJobStore: coreRuntime.persistentJobStore,
        loadRuntime: async () => {
          presentationRuntime ||= createPresentationRuntime({ coreRuntime, dataDir, env: process.env });
          return presentationRuntime;
        },
        reconcile: async () => {
          presentationRuntime ||= createPresentationRuntime({ coreRuntime, dataDir, env: process.env });
          return presentationRuntime.reconciliationService.reconcile({
            limit: readPositiveIntEnv("ENTRY_PRESENTATION_RECONCILIATION_LIMIT", 1000)
          });
        },
        reconciliationIntervalMs: readPositiveIntEnv(
          "ENTRY_PRESENTATION_RECONCILIATION_INTERVAL_MS",
          10 * 60 * 1000
        ),
        log,
        reportError
      })
    : null;

  const industryWorker = selection?.capabilities?.industryDocument
    ? createIndustryWorker({
        lifecycle: coreRuntime.lifecycle,
        persistentJobStore: coreRuntime.persistentJobStore,
        loadRuntime: async () => {
          if (!industryRuntimePromise) {
            industryRuntimePromise = Promise.resolve()
              .then(loadRuntime)
              .then(extendIndustryRuntime)
              .catch((error) => {
                industryRuntimePromise = null;
                throw error;
              });
          }
          return industryRuntimePromise;
        },
        reconcileStalePaperAnalyses: createPaperReconciliation({
          reconciliationStore: coreRuntime.paperReconciliationStore,
          jobStore: coreRuntime.persistentJobStore,
          appendAuditEvent: coreRuntime.appendAuditEvent,
          staleAfterMs: readPositiveIntEnv("INDUSTRY_PAPER_STALE_ANALYSIS_MS", 90 * 60 * 1000)
        }).reconcile,
        reconciliationIntervalMs: readPositiveIntEnv(
          "INDUSTRY_PAPER_RECONCILIATION_INTERVAL_MS",
          5 * 60 * 1000
        ),
        log,
        reportError
      })
    : null;

  function createRunner(job) {
    return presentationWorker?.createRunner(job) || industryWorker?.createRunner(job) || null;
  }

  return Object.freeze({
    createRunner,
    schedulers: Object.freeze([
      presentationWorker && { name: "entry-presentation", runIfDue: presentationWorker.reconcileIfDue },
      industryWorker && { name: "industry-document", runIfDue: industryWorker.reconcileIfDue }
    ].filter(Boolean))
  });
}

module.exports = { createContentWorkerCapabilityRuntime };
