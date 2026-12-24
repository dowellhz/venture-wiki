"use strict";

const { createPostgresSourceProcessingStore } = require("./postgres-source-processing-store.js");
const { createPostgresCompanySimilarityFeedbackStore } = require("./postgres-company-similarity-feedback-store.js");
const { createPostgresEntityWatchStore } = require("./postgres-entity-watch-store.js");
const { createPostgresRelationFeedbackStore } = require("./postgres-relation-feedback-store.js");
const { createPostgresKnowledgeGapStore } = require("./postgres-knowledge-gap-store.js");
const { createPostgresCorpusFrontierStore } = require("./postgres-corpus-frontier-store.js");
const { createPostgresMaintenanceEvidenceStore } = require("./postgres-maintenance-evidence-store.js");
const {
  createPostgresResearchGraphKnowledgeStore
} = require("../content-relation/postgres-research-graph-knowledge-store.js");

function createPostgresKnowledgeOperationsStore({ query, withClient } = {}) {
  return {
    sourceProcessing: createPostgresSourceProcessingStore({ query, withClient }),
    companySimilarityFeedback: createPostgresCompanySimilarityFeedbackStore({ query }),
    entityWatch: createPostgresEntityWatchStore({ query }),
    relationFeedback: createPostgresRelationFeedbackStore({ query }),
    knowledgeGaps: createPostgresKnowledgeGapStore({ query }),
    corpusFrontier: createPostgresCorpusFrontierStore({ query }),
    researchGraphKnowledge: createPostgresResearchGraphKnowledgeStore({ query }),
    maintenanceEvidence: createPostgresMaintenanceEvidenceStore({ query })
  };
}

module.exports = {
  createPostgresKnowledgeOperationsStore
};
