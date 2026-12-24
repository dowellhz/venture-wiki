"use strict";

const {
  createPostgresResearchGraphRuntimePort
} = require("../../storage/data-access/postgres-research-graph-runtime-port.js");

function createTestResearchGraphRuntimePort(store = {}, options = {}) {
  const repository = {
    isEnabled: () => true,
    query: async () => ({ rows: [] }),
    withClient: async (run) => run({ query: async () => ({ rows: [] }) }),
    readEntryById: async () => null,
    readSourcesByIds: async () => [],
    readCompanyDirectoryTaxonomy: async () => [],
    readResearchGraphKnowledgeState: async () => null,
    writeResearchGraphKnowledgeState: async () => ({ ok: true, revision: 1 }),
    recordAuditEvent: async () => {},
    ...store
  };
  if (store.appendAuditEvent && !store.recordAuditEvent) {
    repository.recordAuditEvent = store.appendAuditEvent;
  }
  return createPostgresResearchGraphRuntimePort({ repository, ...options });
}

module.exports = { createTestResearchGraphRuntimePort };
