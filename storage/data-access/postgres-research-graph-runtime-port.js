"use strict";

const {
  createPostgresResearchGraphRepository
} = require("../postgres/reporting/postgres-research-graph-repository.js");

function createPostgresResearchGraphRuntimePort({
  repository,
  investmentFieldTaxonomy = [],
  now,
  withRelationExecutionTransaction = null
} = {}) {
  if (!repository) throw new Error("research graph PostgreSQL repository is required");
  const createRepository = (options = {}) => createPostgresResearchGraphRepository({
    postgresWikiStore: repository,
    investmentFieldTaxonomy: options.investmentFieldTaxonomy || investmentFieldTaxonomy,
    now: options.now || now,
    withRelationExecutionTransaction
  });
  const graphRepository = createRepository();
  return Object.freeze({
    isEnabled: repository.isEnabled.bind(repository),
    readEntryById: repository.readEntryById.bind(repository),
    readSourcesByIds: repository.readSourcesByIds.bind(repository),
    readResearchGraphKnowledgeState: repository.readResearchGraphKnowledgeState.bind(repository),
    writeResearchGraphKnowledgeState: repository.writeResearchGraphKnowledgeState.bind(repository),
    appendAuditEvent: (type, detail = {}) => repository.recordAuditEvent({ type, ...detail }),
    createRepository,
    repository: graphRepository
  });
}

module.exports = { createPostgresResearchGraphRuntimePort };
