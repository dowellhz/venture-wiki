"use strict";

const { Result } = require("../shared/result.js");
const { createEntryDetailQueryService } = require("../entry/entry-detail-query-service.js");
const { attachEvidenceFieldMappings } = require("../source-processing/source-processing-state.js");

function createEntryDirectoryReader(repository) {
  if (!repository) return null;
  return Object.freeze({
    readSummary: () => repository.readWikiDirectorySummary?.()
      || Result.fail("Entry directory summary unavailable", { unavailable: true }),
    readPage: (options) => repository.readWikiDirectoryPage?.(options)
      || Result.fail("Entry directory page unavailable", { unavailable: true }),
    readCompanyRoot: (options) => repository.readWikiDirectoryCompanyRootPage?.(options)
      || Result.fail("Entry company directory unavailable", { unavailable: true })
  });
}

function createEntryReviewDraftReader(stateAccess) {
  return Object.freeze({
    listReviewDrafts: async () => (await stateAccess.readClientStateCore())?.drafts || []
  });
}

function createEntryDetailReader({ repository, stateAccess, companyEvidenceService } = {}) {
  return createEntryDetailQueryService({
    readEntryById: repository?.readEntryById,
    readDraftById: repository?.readDraftById,
    readSourcesByIds: repository?.readSourcesByIds,
    isPrimaryStoreEnabled: () => (
      typeof repository?.isEnabled === "function" ? repository.isEnabled() : Boolean(repository)
    ),
    readEntryBundle: stateAccess.readEntryPdfBundle,
    listSourceProcessingAttempts: repository?.listSourceProcessingAttempts,
    attachEvidenceFieldMappings,
    refreshCompanyNameEvidence: (entry, sources) => {
      if (!companyEvidenceService?.refreshCompanyNameFieldEvidence) return entry;
      const fieldEvidence = companyEvidenceService.refreshCompanyNameFieldEvidence(entry, sources);
      return fieldEvidence === entry.fieldEvidence ? entry : { ...entry, fieldEvidence };
    }
  });
}

function createDeferredEntryVersionApi(container) {
  const call = (method, args) => container.get("entryVersionApiService")[method](...args);
  return Object.freeze({
    compareEntryVersion: (...args) => call("compareEntryVersion", args),
    createEntry: (...args) => call("createEntry", args),
    getEntryVersion: (...args) => call("getEntryVersion", args),
    listEntryVersions: (...args) => call("listEntryVersions", args),
    restoreEntryVersion: (...args) => call("restoreEntryVersion", args),
    restoreEntryVersionField: (...args) => call("restoreEntryVersionField", args),
    updateEntry: (...args) => call("updateEntry", args)
  });
}

function createDeferredEntryLookupReader(container) {
  const entries = () => container.get("wikiRepositoryV2").entries;
  return Object.freeze({
    getById: (...args) => entries().getById(...args),
    findByNames: (...args) => entries().findByNames(...args),
    searchText: (...args) => entries().searchText(...args)
  });
}

module.exports = {
  createDeferredEntryLookupReader,
  createDeferredEntryVersionApi,
  createEntryDetailReader,
  createEntryDirectoryReader,
  createEntryReviewDraftReader
};
