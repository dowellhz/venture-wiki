"use strict";

const MAINTENANCE_JOB_EXECUTION_CAPABILITIES = Object.freeze([
  "searchEntriesByText", "readCompanyEntryRefs", "readIngestContext", "readEntrySourceState",
  "readDraftById", "readLatestCompanyDraftByTitle", "readDraftApprovalState",
  "readDraftApprovalContext", "rejectDraftRecord", "writeDraftRecord",
  "commitBlockedDraftQualityDecision", "commitApprovedDraftState",
  "commitRegenerationDraftState", "readSourceById", "writeSourceVectorIndexState",
  "recordEntryVersion", "recordEntryVersionAndUpdatePointer", "readLatestEntryQualityDecision",
  "registerEntityIdentity", "findEntityAliasCandidates", "findEntityIdentifierCandidates",
  "recordEntityResolutionDecision", "readEntityIdentityMetrics", "splitEntityIdentityRedirect",
  "upsertEntityRelationship", "revokeEntityRelationship", "listEntityRelationships",
  "findEntityIdentityByResource", "commitPersonEnrichmentMutation", "updateCompanyPeopleLinks",
  "applyCompanyDirectoryClassification", "updateEntrySearchDocument",
  "updateCompanyAutoRemediationState", "updateCompanyProfileLineage",
  "enqueueClassificationJob", "enqueueClassificationRetry", "readCompanyDirectoryTaxonomy",
  "readCompanyCeoRecoveryState", "readCompanyCeoRecoveryPersons", "commitCompanyCeoRecovery",
  "readRadarModelBudget", "writeRadarModelBudget", "readRadarModelBudgetCandidate",
  "bindRadarModelBudgetIdentity", "claimFinancingRadarCandidateWork",
  "checkFinancingRadarCandidateWork", "checkpointFinancingRadarCandidateWork",
  "releaseFinancingRadarCandidateWork", "readRadarRelationBudgetBinding",
  "readRadarRemediationBudgetBinding", "readRadarCeoRecoveryBudgetBinding",
  "readRadarPersonEnrichmentBudgetBinding", "readRadarFactAuditBudgetBinding",
  "readRadarClassificationBudgetBinding", "recordSourceProcessingAttempts",
  "listSourceProcessingAttempts", "openIndexModelBudget", "writeIndexModelBudget"
]);

module.exports = { MAINTENANCE_JOB_EXECUTION_CAPABILITIES };
