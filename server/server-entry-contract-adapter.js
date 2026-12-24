"use strict";

function createEntryContractAdapter({ applicationModuleCatalog } = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("Entry contract adapter requires an application module catalog");
  }

  const executeCommand = (name, message, context) => applicationModuleCatalog.executeContract({
    kind: "command",
    name,
    version: 1,
    message,
    ...(context === undefined ? {} : { context })
  });
  const executeQuery = (name, message) => applicationModuleCatalog.executeContract({
    kind: "query",
    name,
    version: 1,
    message
  });

  return Object.freeze({
    approveDraft: (message) => executeCommand("entry.publish", message),
    autoFixDraft: (message) => executeCommand("entry.auto-fix-draft", message),
    deleteEntry: (message) => executeCommand("entry.delete", message),
    ignoreEntrySourceWarning: (message) => executeCommand("entry.source-warning.ignore", message),
    regenerateEntryDraft: (message, context) => executeCommand("entry.regenerate", message, context),
    rejectDraft: (message) => executeCommand("entry.archive-draft", message),
    removeEntrySourceRef: (message) => executeCommand("entry.source-ref.remove", message),
    createEntry: (message) => executeCommand("entry.create", message),
    updateEntry: (message) => executeCommand("entry.update", message),
    listEntryVersions: (entryId, options = {}) => executeQuery(
      "entry.version.list", { entryId, limit: options.limit, offset: options.offset }
    ),
    getEntryVersion: (versionId) => executeQuery("entry.version.get", { versionId }),
    compareEntryVersion: (versionId) => executeQuery("entry.version.compare", { versionId }),
    restoreEntryVersion: (message) => executeCommand("entry.version.restore", message),
    restoreEntryVersionField: (message) => executeCommand("entry.version.restore-field", message),
    readDraftDetail: (draftId) => executeQuery("entry.draft-detail", { draftId }),
    listReviewDrafts: () => executeQuery("entry.review-drafts.list", {}),
    readDirectorySummary: () => executeQuery("entry.directory.summary", {}),
    readDirectoryPage: (options) => executeQuery("entry.directory.page", options),
    readDirectoryCompanyRoot: (options) => executeQuery("entry.directory.company-root", options)
  });
}

module.exports = { createEntryContractAdapter };
