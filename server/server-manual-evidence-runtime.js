"use strict";
const { createManualEvidenceLeaseMonitor } = require("../radar-company/manual-evidence-lease-monitor.js");
const { prepareManualEvidenceTimeBudget } = require("../radar-company/manual-evidence-time-budget.js");
const { getManualEvidenceTimeLimits } = require("../shared/runtime-config.js");
const { randomUUID } = require("node:crypto");
const { createManualEvidenceWorkService } = require("../radar-company/manual-evidence-work-service.js");
const { createFinancingRadarCandidateWorkCoordinator } = require("../radar-company/financing-radar-candidate-work-coordinator.js");
const { createServerRadarModelBudgetRuntime } = require("./server-radar-model-budget-runtime.js");
function createServerManualEvidenceRuntime(store) {
  return createManualEvidenceWorkService({ store,
    prepareTimeBudget: claim => { const limits = getManualEvidenceTimeLimits(); return prepareManualEvidenceTimeBudget(claim, limits.maxActiveMs, Date.now(), limits.maxAttemptMs); },
    createLeaseMonitor: options => createManualEvidenceLeaseMonitor({ ...options, checkWork: work => store.checkFinancingRadarCandidateWork(work) }),
    coordinator: createFinancingRadarCandidateWorkCoordinator({ store, id: () => randomUUID() }),
    prepareBudget: createServerRadarModelBudgetRuntime(store).prepareCandidate });
}
module.exports = { createServerManualEvidenceRuntime };
