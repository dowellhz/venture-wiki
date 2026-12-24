"use strict";

const { create: createPersonFactModel } = require("../../person/model/person-fact-model.js");
const { attachEntrySearchDocument } = require("../../entry/entry-search-document-service.js");

const personFactModel = createPersonFactModel();

function createPostgresEntryStoragePreparationService({ industryReportStore } = {}) {
  if (typeof industryReportStore?.prepareEntryForStorage !== "function") {
    throw new TypeError("postgres entry preparation requires industryReportStore.prepareEntryForStorage");
  }

  async function prepare(entry = {}) {
    const { entryRevision: _entryRevision, ...persistableEntry } = entry;
    const normalized = normalizePersonEntryDerivedFields(persistableEntry);
    return industryReportStore.prepareEntryForStorage(attachEntrySearchDocument(normalized));
  }

  return { prepare };
}

function normalizePersonEntryDerivedFields(entry = {}) {
  return personFactModel.rebuildPersonDerivedFields(entry);
}

module.exports = {
  createPostgresEntryStoragePreparationService,
  normalizePersonEntryDerivedFields
};
