"use strict";

const {
  createPostgresCompanyEntryCommandStore
} = require("../company/postgres-company-entry-command-store.js");
const { createPostgresEntryCommandStore } = require("../entry/postgres-entry-command-store.js");
const {
  createPostgresEntrySourceLinkCommandStore
} = require("../entry/postgres-entry-source-link-command-store.js");
const {
  createPostgresPersonEntryCommandStore
} = require("../person/postgres-person-entry-command-store.js");
const {
  createPostgresReportEntryCommandStore
} = require("../reporting/postgres-report-entry-command-store.js");

function createPostgresEntryCommandStores({
  withClient,
  prepareEntryForStorage,
  upsertEntryWithClient,
  upsertSourceWithClient,
  upsertIndustryReportWithClient,
  updateIndustryReportReferenceWithClient,
  recordEntryVersionWithClient,
  outboxStore,
  auditStore,
  appendAuditEvent,
  fallbackTaxonomy = [],
  writeDraftRecord,
  commitApprovedDraftState
} = {}) {
  const shared = {
    withClient,
    prepareEntryForStorage,
    upsertEntryWithClient,
    recordEntryVersionWithClient,
    appendOutboxEventWithClient: (client, event) => outboxStore.appendEventWithClient(client, event),
    appendAuditEventWithClient: (client, event) => auditStore.recordAuditEventWithClient(client, event)
  };
  return {
    companyEntryCommandStore: createPostgresCompanyEntryCommandStore({
      ...shared,
      recordEntryVersionWithClient: shared.recordEntryVersionWithClient,
      fallbackTaxonomy,
      appendAuditEvent
    }),
    entryCommandStore: createPostgresEntryCommandStore({ ...shared, upsertIndustryReportWithClient }),
    entrySourceLinkCommandStore: createPostgresEntrySourceLinkCommandStore({
      ...shared,
      upsertSourceWithClient
    }),
    personEntryCommandStore: createPostgresPersonEntryCommandStore({ ...shared, upsertIndustryReportWithClient }),
    reportEntryCommandStore: createPostgresReportEntryCommandStore({
      ...shared,
      upsertIndustryReportWithClient,
      updateIndustryReportReferenceWithClient,
      writeDraftRecord,
      commitApprovedDraft: commitApprovedDraftState
    })
  };
}

module.exports = { createPostgresEntryCommandStores };
