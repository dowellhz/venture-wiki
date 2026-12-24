"use strict";

const { createPostgresWikiStore } = require("../postgres/postgres-wiki-store.js");
const {
  DATA_ACCESS_CAPABILITIES,
  createRequiredCapabilityView
} = require("./runtime-data-access.js");
const {
  createPostgresWebPageCorpusStore
} = require("../postgres/crawler/postgres-web-page-corpus-store.js");
const {
  createPostgresContentRelationRepository
} = require("../postgres/content-relation/postgres-content-relation-repository.js");
const {
  createPostgresContentRecommendationRepository
} = require("../postgres/recommendation/postgres-content-recommendation-repository.js");
const {
  createPostgresLegalDocumentStore
} = require("../postgres/legal-document/postgres-legal-document-store.js");
const {
  createPostgresBatchIngestQueueStore
} = require("../jobs/batch-ingest-queue-store.js");
const {
  createPostgresMeetingPrepRepository
} = require("../postgres/meeting-prep/postgres-meeting-prep-repository.js");
const {
  createPostgresMeetingSumRepository
} = require("../postgres/meeting-sum/postgres-meeting-sum-repository.js");
const {
  createPostgresMcpAuthorizationStore
} = require("../postgres/mcp/postgres-mcp-authorization-store.js");
const {
  createPostgresMcpContentStore
} = require("../postgres/mcp/postgres-mcp-content-store.js");
const {
  createPostgresMcpResearchStore
} = require("../postgres/mcp/postgres-mcp-research-store.js");
const {
  createPostgresResearchGraphRuntimePort
} = require("./postgres-research-graph-runtime-port.js");

function createPostgresServerRuntimeStorage({ rootDir, ...options } = {}) {
  const repository = createPostgresWikiStore(options);
  const queryPort = {
    query: repository.query,
    withClient: repository.withClient
  };
  return Object.freeze({
    dataAccess: createRequiredCapabilityView(
      "wiki-api",
      DATA_ACCESS_CAPABILITIES.serverRuntime,
      { repository }
    ),
    batchIngestQueueStore: createPostgresBatchIngestQueueStore({ postgresWikiStore: repository }),
    contentRelationRepository: createPostgresContentRelationRepository({ postgresWikiStore: repository }),
    recommendationRepository: createPostgresContentRecommendationRepository({
      postgresWikiStore: repository
    }),
    legalDocumentStore: createPostgresLegalDocumentStore({
      ...queryPort,
      ensureSchema: repository.ensureSchema,
      rootDir
    }),
    meetingPrepRepository: createPostgresMeetingPrepRepository({ query: repository.query }),
    meetingSumRepository: createPostgresMeetingSumRepository({ query: repository.query }),
    mcpStores: Object.freeze({
      authorizationStore: createPostgresMcpAuthorizationStore(queryPort),
      contentStore: createPostgresMcpContentStore(queryPort),
      researchStore: createPostgresMcpResearchStore(queryPort)
    }),
    webPageCorpusStore: createPostgresWebPageCorpusStore({
      query: repository.query,
      ensureSchema: repository.ensureSchema
    }),
    createResearchGraphService: (serviceOptions = {}) => {
      const { createResearchGraphService } = require("../../report/research-graph-service.js");
      return createResearchGraphService({
        ...serviceOptions,
        runtimePort: createPostgresResearchGraphRuntimePort({
          repository,
          investmentFieldTaxonomy: serviceOptions.investmentFieldTaxonomy,
          now: serviceOptions.now,
          withRelationExecutionTransaction: serviceOptions.withRelationExecutionTransaction
        })
      });
    }
  });
}

module.exports = { createPostgresServerRuntimeStorage };
