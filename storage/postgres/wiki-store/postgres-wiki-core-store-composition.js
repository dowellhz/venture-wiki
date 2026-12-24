"use strict";

const { createPostgresSourceIndexStateStore } = require("../indexing/postgres-source-index-state-store.js");
const { createPostgresAuthStateStore } = require("../control-plane/postgres-auth-state-store.js");
const { createPostgresEntryQualityDecisionCommandStore } = require("../quality/postgres-entry-quality-decision-command-store.js");
const { PostgresEntryQualityDecisionStore } = require("../quality/postgres-entry-quality-decision-store.js");
const { PostgresOutboxStore } = require("../workflow/postgres-outbox-store.js");
const { createPostgresEntryVersionStore } = require("../postgres-entry-version-store.js");
const { createPostgresJobStore } = require("../postgres-job-store.js");
const { createPostgresIndustryReportStore } = require("../postgres-industry-report-store.js");
const { createPostgresIndustryProspectusStore } = require("./postgres-industry-prospectus-store.js");
const { createPostgresUsCompanyRadarStore } = require("../postgres-us-company-radar-store.js");
const { createPostgresWeeklyFinancingSubscriptionStore } = require("../postgres-weekly-financing-subscriptions.js");
const { createPostgresKnowledgeOperationsStore } = require("../knowledge-operations/postgres-knowledge-operations-store.js");
const { createPostgresPipelineCheckpointStore } = require("../knowledge-operations/postgres-pipeline-checkpoint-store.js");
const { createPostgresAuditStore, createPostgresSourceStore } = require("../postgres-core-data-store.js");
const { createPostgresEntryStoragePreparationService } = require("../postgres-entry-storage-preparation-service.js");
const { dateOrNull, stableHash } = require("../postgres-wiki-utils.js");

function createPostgresWikiCoreStores({
  query, withClient, getPool, ensureSchema, entryContentStore, entryStoragePreparer,
  entryContentInlineMaxChars, createNativeUsCompanyApis
} = {}) {
  const auditStore = createPostgresAuditStore({ query, withClient, dateOrNull });
  const outboxStore = new PostgresOutboxStore({ query, withClient });
  const qualityDecisionStore = new PostgresEntryQualityDecisionStore({ query });
  const authStateStore = createPostgresAuthStateStore({ query });
  const entryVersionStore = createPostgresEntryVersionStore({ query, withClient });
  const { writeSourceVectorIndexState } = createPostgresSourceIndexStateStore({ withClient, stableHash });
  const sourceStore = createPostgresSourceStore({ query, stableHash, dateOrNull });
  const weeklyFinancingSubscriptionStore = createPostgresWeeklyFinancingSubscriptionStore({ query });
  const knowledgeOperations = createPostgresKnowledgeOperationsStore({ query, withClient });
  const pipelineCheckpointStore = createPostgresPipelineCheckpointStore({ query });
  const usCompanyRadarStore = createPostgresUsCompanyRadarStore({ query, withClient, dateOrNull });
  const { usCompanyApi, usCompanyFundingApi, usCompanyDiscoveryApi } = createNativeUsCompanyApis({ query, withClient });
  const industryReportStore = createPostgresIndustryReportStore({
    query, entryContentStore, entryContentInlineMaxChars
  });
  const prepareEntryForStorage = entryStoragePreparer
    || createPostgresEntryStoragePreparationService({ industryReportStore }).prepare;
  const industryProspectusStore = createPostgresIndustryProspectusStore({ query });
  const jobStore = createPostgresJobStore({ query, withClient, getPool, ensureSchema, dateOrNull });
  return {
    auditStore, outboxStore, qualityDecisionStore, authStateStore, entryVersionStore,
    writeSourceVectorIndexState, sourceStore, weeklyFinancingSubscriptionStore,
    knowledgeOperations, pipelineCheckpointStore, usCompanyRadarStore,
    usCompanyApi, usCompanyFundingApi, usCompanyDiscoveryApi, industryReportStore,
    prepareEntryForStorage, industryProspectusStore, jobStore
  };
}

function createQualityDecisionCommandStore({ withClient, upsertDraftWithClient, qualityDecisionStore }) {
  return createPostgresEntryQualityDecisionCommandStore({
    withClient,
    upsertDraftWithClient,
    appendDecisionWithClient: (client, decision) => qualityDecisionStore.appendDecisionWithClient(client, decision)
  });
}

module.exports = { createPostgresWikiCoreStores, createQualityDecisionCommandStore };
