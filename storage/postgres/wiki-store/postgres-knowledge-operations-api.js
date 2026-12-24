"use strict";

function createPostgresKnowledgeOperationsApi(knowledgeOperations = {}) {
  return {
    recordSourceProcessingAttempts: knowledgeOperations.sourceProcessing?.recordSourceProcessingAttempts,
    listSourceProcessingAttempts: knowledgeOperations.sourceProcessing?.listSourceProcessingAttempts,
    upsertCompanySimilarityFeedback: knowledgeOperations.companySimilarityFeedback?.upsertCompanySimilarityFeedback,
    listCompanySimilarityFeedback: knowledgeOperations.companySimilarityFeedback?.listCompanySimilarityFeedback,
    upsertEntityWatch: knowledgeOperations.entityWatch?.upsertEntityWatch,
    deleteEntityWatch: knowledgeOperations.entityWatch?.deleteEntityWatch,
    listEntityWatches: knowledgeOperations.entityWatch?.listEntityWatches,
    listEntityWatchChanges: knowledgeOperations.entityWatch?.listEntityWatchChanges,
    markEntityWatchesSeen: knowledgeOperations.entityWatch?.markEntityWatchesSeen,
    upsertRelationFeedback: knowledgeOperations.relationFeedback?.upsertRelationFeedback,
    listRelationFeedback: knowledgeOperations.relationFeedback?.listRelationFeedback,
    upsertKnowledgeGapWorkItem: knowledgeOperations.knowledgeGaps?.upsertKnowledgeGapWorkItem,
    listKnowledgeGapWorkItems: knowledgeOperations.knowledgeGaps?.listKnowledgeGapWorkItems,
    claimKnowledgeGapResearch: knowledgeOperations.knowledgeGaps?.claimKnowledgeGapResearch,
    completeKnowledgeGapResearch: knowledgeOperations.knowledgeGaps?.completeKnowledgeGapResearch,
    releaseKnowledgeGapResearch: knowledgeOperations.knowledgeGaps?.releaseKnowledgeGapResearch,
    readCorpusFrontierCursor: knowledgeOperations.corpusFrontier?.readCorpusFrontierCursor,
    writeCorpusFrontierCursor: knowledgeOperations.corpusFrontier?.writeCorpusFrontierCursor,
    readCorpusFrontierBatch: knowledgeOperations.corpusFrontier?.readCorpusFrontierBatch,
    readResearchGraphKnowledgeState:
      knowledgeOperations.researchGraphKnowledge?.readResearchGraphKnowledgeState,
    writeResearchGraphKnowledgeState:
      knowledgeOperations.researchGraphKnowledge?.writeResearchGraphKnowledgeState,
    readMaintenanceEvidenceInputs: knowledgeOperations.maintenanceEvidence?.readMaintenanceEvidenceInputs
  };
}

module.exports = { createPostgresKnowledgeOperationsApi };
