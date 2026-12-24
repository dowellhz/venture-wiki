"use strict";
const { createFinancingClassificationBudgetContextService } = require("../radar-company/financing-classification-budget-context-service.js");
const { createFinancingPublishedEntryBudgetContextService } = require("../radar-company/financing-published-entry-budget-context-service.js");
const { randomUUID } = require("node:crypto");
const { createFinancingRadarCandidateWorkCoordinator } = require("../radar-company/financing-radar-candidate-work-coordinator.js");
const { createFinancingDraftApprovalBudgetService } = require("../radar-company/financing-draft-approval-budget-service.js");

const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
const { createFinancingModelBudgetSessionService } = require("../radar-company/financing-model-budget-session-service.js");
const { createFinancingModelBudgetContextService } = require("../radar-company/financing-model-budget-context-service.js");
const { createFinancingModelBudgetInitializationService } = require("../radar-company/financing-model-budget-initialization-service.js");
const { getFinancingRadarModelBudgetConfig } = require("../shared/runtime-config.js");
const { createFinancingModelBudgetIdentityService } = require("../radar-company/financing-model-budget-identity-service.js");
const { createFinancingCandidateModelBudgetContextService } = require("../radar-company/financing-candidate-model-budget-context-service.js");

const { createFinancingScanModelBudgetContextService } = require("../radar-company/financing-scan-model-budget-context-service.js");

function createServerRadarModelBudgetRuntime(store) {
  const initializer = createFinancingModelBudgetInitializationService({ getPolicy: getFinancingRadarModelBudgetConfig });
  const budgetSessions = store?.isEnabled?.() && typeof store.readRadarModelBudget === "function"
    && typeof store.writeRadarModelBudget === "function"
    ? createFinancingModelBudgetSessionService({ store, createBudgetService: createModelCallBudgetService,
      initializeCheckpoint: initializer.initialize }) : null;
  const identityResolver = budgetSessions && typeof store.readRadarModelBudgetCandidate === "function"
    && typeof store.bindRadarModelBudgetIdentity === "function" ? createFinancingModelBudgetIdentityService({ store }) : null;
  const candidateBudget = createFinancingCandidateModelBudgetContextService({ store, budgetSessions });
  const draftApproval = createFinancingDraftApprovalBudgetService({ store, prepareBudget: candidateBudget.prepare,
    coordinator: createFinancingRadarCandidateWorkCoordinator({ store, id: prefix => `${prefix}_${randomUUID()}` }) });
  return { ...createFinancingModelBudgetContextService({ budgetSessions, identityResolver }),
    runDraftApproval: draftApproval.run,
    prepareRelation: createFinancingPublishedEntryBudgetContextService({ budgetSessions, kind: "relation-projection",
      readBinding: store?.readRadarRelationBudgetBinding?.bind(store) }).prepare,
    prepareRemediation: createFinancingPublishedEntryBudgetContextService({ budgetSessions, kind: "remediation-job",
      readBinding: store?.readRadarRemediationBudgetBinding?.bind(store) }).prepare,
    prepareCeoRecovery: createFinancingPublishedEntryBudgetContextService({ budgetSessions, kind: "ceo-recovery-job",
      readBinding: store?.readRadarCeoRecoveryBudgetBinding?.bind(store) }).prepare,
    preparePersonEnrichment: createFinancingPublishedEntryBudgetContextService({ budgetSessions, kind: "person-enrichment-job",
      readBinding: store?.readRadarPersonEnrichmentBudgetBinding?.bind(store) }).prepare,
    prepareFactAudit: createFinancingPublishedEntryBudgetContextService({ budgetSessions, kind: "fact-audit-job",
      readBinding: store?.readRadarFactAuditBudgetBinding?.bind(store) }).prepare,
    prepareClassification: createFinancingClassificationBudgetContextService({ store, budgetSessions }).prepare,
    prepareScan: createFinancingScanModelBudgetContextService({ budgetSessions }).prepare,
    prepareCandidate: candidateBudget.prepare };
}

module.exports = { createServerRadarModelBudgetRuntime };
