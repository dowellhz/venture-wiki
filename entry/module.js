"use strict";

const { defineApplicationModule } = require("../core/application-module.js");
const { Result } = require("../shared/result.js");

const ENTRY_MODULE_CAPABILITIES = Object.freeze({
  DETAIL_READER: "entry.detail-reader",
  DIRECTORY_READER: "entry.directory-reader",
  LOOKUP_READER: "entry.lookup-reader",
  REVIEW_DRAFT_READER: "entry.review-draft-reader",
  SERVICE: "entry.contract-service",
  VERSION_API: "entry.version-api",
  WORKFLOW: "entry.workflow-service",
  QUALITY_SERVICE: "quality-decision.service"
});

function createEntryModule() {
  const capability = ENTRY_MODULE_CAPABILITIES;
  return defineApplicationModule({
    name: "entry",
    version: "1",
    requires: [capability.WORKFLOW, capability.DETAIL_READER, capability.VERSION_API],
    optional: [
      capability.QUALITY_SERVICE,
      capability.LOOKUP_READER,
      capability.DIRECTORY_READER,
      capability.REVIEW_DRAFT_READER
    ],
    provides: [capability.SERVICE],
    contracts: [
      { kind: "command", name: "entry.archive-draft", version: 1, role: "handles" },
      { kind: "command", name: "entry.auto-fix-draft", version: 1, role: "handles" },
      { kind: "command", name: "entry.publish", version: 1, role: "handles" },
      { kind: "command", name: "entry.regenerate", version: 1, role: "handles" },
      { kind: "command", name: "entry.delete", version: 1, role: "handles" },
      { kind: "command", name: "entry.create", version: 1, role: "handles" },
      { kind: "command", name: "entry.update", version: 1, role: "handles" },
      { kind: "command", name: "entry.source-ref.remove", version: 1, role: "handles" },
      { kind: "command", name: "entry.source-warning.ignore", version: 1, role: "handles" },
      { kind: "command", name: "entry.version.restore", version: 1, role: "handles" },
      { kind: "command", name: "entry.version.restore-field", version: 1, role: "handles" },
      { kind: "query", name: "entry.detail", version: 1, role: "handles" },
      { kind: "query", name: "entry.draft-detail", version: 1, role: "handles" },
      { kind: "query", name: "entry.review-drafts.list", version: 1, role: "handles" },
      { kind: "query", name: "entry.directory.summary", version: 1, role: "handles" },
      { kind: "query", name: "entry.directory.page", version: 1, role: "handles" },
      { kind: "query", name: "entry.directory.company-root", version: 1, role: "handles" },
      { kind: "query", name: "entry.lookup.get", version: 1, role: "handles" },
      { kind: "query", name: "entry.lookup.find-by-names", version: 1, role: "handles" },
      { kind: "query", name: "entry.lookup.search", version: 1, role: "handles" },
      { kind: "query", name: "entry.version.list", version: 1, role: "handles" },
      { kind: "query", name: "entry.version.get", version: 1, role: "handles" },
      { kind: "query", name: "entry.version.compare", version: 1, role: "handles" }
    ],
    create: (context) => {
      const workflow = context[capability.WORKFLOW];
      const detailReader = context[capability.DETAIL_READER];
      const versionApi = assertVersionApi(context[capability.VERSION_API]);
      const qualityService = context[capability.QUALITY_SERVICE];
      const lookupReader = context[capability.LOOKUP_READER] || null;
      const directoryReader = context[capability.DIRECTORY_READER] || null;
      const reviewDraftReader = context[capability.REVIEW_DRAFT_READER] || null;
      if (typeof detailReader?.readDetail !== "function") {
        throw new Error("Entry detail reader method unavailable: readDetail");
      }
      const service = Object.freeze({
        archiveDraft: (message) => workflow.rejectDraft(message),
        autoFixDraft: (message) => workflow.autoFixDraft(message),
        publish: (message) => workflow.approveDraft(message),
        regenerate: (message, executionContext) => workflow.regenerateEntryDraft(message, executionContext),
        deleteEntry: (message) => workflow.deleteEntry(message),
        removeSourceRef: (message) => workflow.removeEntrySourceRef(message),
        ignoreSourceWarning: (message) => workflow.ignoreEntrySourceWarning(message),
        createEntry: (message) => versionApi.createEntry(message),
        updateEntry: (message) => versionApi.updateEntry(message),
        restoreVersion: (message) => versionApi.restoreEntryVersion(message),
        restoreVersionField: (message) => versionApi.restoreEntryVersionField(message),
        listVersions: (message = {}) => versionApi.listEntryVersions(message.entryId, {
          limit: message.limit,
          offset: message.offset
        }),
        getVersion: (message = {}) => versionApi.getEntryVersion(message.versionId),
        compareVersion: (message = {}) => versionApi.compareEntryVersion(message.versionId),
        readDetail: (message) => detailReader.readDetail(message, {
          readLatestQualityDecision: qualityService?.readLatestDecision
        }),
        readDraftDetail: (message) => invokeDetail(detailReader, "readDraftDetail", [message, {
          readLatestQualityDecision: qualityService?.readLatestDecision
        }]),
        listReviewDrafts: () => invokeDetail(reviewDraftReader, "listReviewDrafts", []),
        readDirectorySummary: () => invokeDetail(directoryReader, "readSummary", []),
        readDirectoryPage: (message) => invokeDetail(directoryReader, "readPage", [message]),
        readDirectoryCompanyRoot: (message) => invokeDetail(
          directoryReader, "readCompanyRoot", [message]
        ),
        getEntry: (message = {}) => invokeLookup(lookupReader, "getById", [message.entryId]),
        findEntriesByNames: (message = {}) => invokeLookup(
          lookupReader, "findByNames", [message.names]
        ),
        searchEntries: (message = {}) => invokeLookup(
          lookupReader, "searchText", [message.query, message.options]
        )
      });
      return {
        capabilities: { [capability.SERVICE]: service },
        contractHandlers: [
          { kind: "command", name: "entry.archive-draft", version: 1, handler: service.archiveDraft },
          { kind: "command", name: "entry.auto-fix-draft", version: 1, handler: service.autoFixDraft },
          { kind: "command", name: "entry.publish", version: 1, handler: service.publish },
          { kind: "command", name: "entry.regenerate", version: 1, handler: service.regenerate },
          { kind: "command", name: "entry.delete", version: 1, handler: service.deleteEntry },
          { kind: "command", name: "entry.create", version: 1, handler: service.createEntry },
          { kind: "command", name: "entry.update", version: 1, handler: service.updateEntry },
          { kind: "command", name: "entry.source-ref.remove", version: 1, handler: service.removeSourceRef },
          { kind: "command", name: "entry.source-warning.ignore", version: 1, handler: service.ignoreSourceWarning },
          { kind: "command", name: "entry.version.restore", version: 1, handler: service.restoreVersion },
          { kind: "command", name: "entry.version.restore-field", version: 1, handler: service.restoreVersionField },
          { kind: "query", name: "entry.detail", version: 1, handler: service.readDetail },
          { kind: "query", name: "entry.draft-detail", version: 1, handler: service.readDraftDetail },
          { kind: "query", name: "entry.review-drafts.list", version: 1, handler: service.listReviewDrafts },
          { kind: "query", name: "entry.directory.summary", version: 1, handler: service.readDirectorySummary },
          { kind: "query", name: "entry.directory.page", version: 1, handler: service.readDirectoryPage },
          { kind: "query", name: "entry.directory.company-root", version: 1, handler: service.readDirectoryCompanyRoot },
          { kind: "query", name: "entry.lookup.get", version: 1, handler: service.getEntry },
          { kind: "query", name: "entry.lookup.find-by-names", version: 1, handler: service.findEntriesByNames },
          { kind: "query", name: "entry.lookup.search", version: 1, handler: service.searchEntries },
          { kind: "query", name: "entry.version.list", version: 1, handler: service.listVersions },
          { kind: "query", name: "entry.version.get", version: 1, handler: service.getVersion },
          { kind: "query", name: "entry.version.compare", version: 1, handler: service.compareVersion }
        ]
      };
    }
  });
}

function invokeLookup(reader, method, args) {
  return typeof reader?.[method] === "function"
    ? reader[method](...args)
    : Result.fail("Entry 查询能力未启用", { unavailable: true });
}

function invokeDetail(reader, method, args) {
  return typeof reader?.[method] === "function"
    ? reader[method](...args)
    : Result.fail("Entry 详情查询能力未启用", { unavailable: true });
}

function assertVersionApi(service) {
  for (const method of [
    "compareEntryVersion",
    "createEntry",
    "getEntryVersion",
    "listEntryVersions",
    "restoreEntryVersion",
    "restoreEntryVersionField",
    "updateEntry"
  ]) {
    if (typeof service?.[method] !== "function") {
      throw new Error(`Entry version API method unavailable: ${method}`);
    }
  }
  return service;
}

module.exports = { ENTRY_MODULE_CAPABILITIES, createEntryModule };
