"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createApplicationModuleCatalog } = require("../core/application-module-catalog.js");
const { ENTRY_MODULE_CAPABILITIES, createEntryModule } = require("../entry/module.js");

test("Entry module owns versioned detail and workflow contracts", async () => {
  const calls = [];
  const catalog = createApplicationModuleCatalog({
    capabilities: {
      [ENTRY_MODULE_CAPABILITIES.WORKFLOW]: {
        approveDraft: async (message) => { calls.push(["publish", message.draftId]); return { ok: true, entryId: "entry_1" }; },
        rejectDraft: async (message) => { calls.push(["archive", message.draftId]); return { ok: true, draftId: message.draftId }; },
        autoFixDraft: async (message) => { calls.push(["auto-fix", message.draftId]); return { ok: true, draftId: message.draftId }; },
        regenerateEntryDraft: async (message, context) => {
          calls.push(["regenerate", message.entryId, context.traceId]);
          return { ok: true, entryId: message.entryId };
        },
        deleteEntry: async (message) => { calls.push(["delete", message.entryId]); return { ok: true }; },
        removeEntrySourceRef: async (message) => { calls.push(["remove-source", message.sourceId]); return { ok: true }; },
        ignoreEntrySourceWarning: async (message) => { calls.push(["ignore-source", message.sourceId]); return { ok: true }; }
      },
      [ENTRY_MODULE_CAPABILITIES.DETAIL_READER]: {
        readDetail: async (message) => ({ ok: true, entry: { id: message.entryId } }),
        readDraftDetail: async (message) => ({ ok: true, draft: { id: message.draftId } })
      },
      [ENTRY_MODULE_CAPABILITIES.DIRECTORY_READER]: {
        readSummary: async () => ({ counts: { "公司": 1 } }),
        readPage: async (message) => ({ items: [], options: message }),
        readCompanyRoot: async (message) => ({ items: [{ id: "company_1" }], options: message })
      },
      [ENTRY_MODULE_CAPABILITIES.LOOKUP_READER]: {
        getById: async (entryId) => ({ id: entryId }),
        findByNames: async (names) => names.map((name) => ({ title: name })),
        searchText: async (query, options) => [{ title: query, limit: options.limit }]
      },
      [ENTRY_MODULE_CAPABILITIES.REVIEW_DRAFT_READER]: {
        listReviewDrafts: async () => [{ id: "draft_review_1" }]
      },
      [ENTRY_MODULE_CAPABILITIES.VERSION_API]: {
        createEntry: async (message) => ({ ok: true, entryId: message.entry?.id }),
        updateEntry: async (message) => ({ ok: true, entryId: message.entryId }),
        listEntryVersions: async (entryId, options) => ({ ok: true, entryId, options }),
        getEntryVersion: async (versionId) => ({ ok: true, versionId }),
        compareEntryVersion: async (versionId) => ({ ok: true, versionId }),
        restoreEntryVersion: async (message) => ({ ok: true, versionId: message.versionId }),
        restoreEntryVersionField: async (message) => ({ ok: true, field: message.field })
      }
    }
  });
  catalog.register(createEntryModule());
  await catalog.start();

  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "entry.update",
    version: 1,
    message: { entryId: "entry_1", patch: { summary: "updated" } }
  }), { ok: true, entryId: "entry_1" });
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "entry.version.list",
    version: 1,
    message: { entryId: "entry_1", limit: "10", offset: "2" }
  }), { ok: true, entryId: "entry_1", options: { limit: "10", offset: "2" } });
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "entry.auto-fix-draft",
    version: 1,
    message: { draftId: "draft_3" }
  }), { ok: true, draftId: "draft_3" });
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "entry.publish",
    version: 1,
    message: { draftId: "draft_1" }
  }), { ok: true, entryId: "entry_1" });
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "entry.archive-draft",
    version: 1,
    message: { draftId: "draft_2", expectedDraftRevision: "revision_2" }
  }), { ok: true, draftId: "draft_2" });
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "entry.detail",
    version: 1,
    message: { entryId: "entry_1" }
  }), { ok: true, entry: { id: "entry_1" } });
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "entry.draft-detail",
    version: 1,
    message: { draftId: "draft_1" }
  }), { ok: true, draft: { id: "draft_1" } });
  assert.deepEqual(await catalog.executeContract({
    kind: "query", name: "entry.review-drafts.list", version: 1, message: {}
  }), [{ id: "draft_review_1" }]);
  assert.deepEqual(await catalog.executeContract({
    kind: "query", name: "entry.directory.summary", version: 1, message: {}
  }), { counts: { "公司": 1 } });
  assert.deepEqual(await catalog.executeContract({
    kind: "query", name: "entry.directory.page", version: 1,
    message: { type: "行业", page: 2 }
  }), { items: [], options: { type: "行业", page: 2 } });
  assert.deepEqual(await catalog.executeContract({
    kind: "query", name: "entry.lookup.get", version: 1,
    message: { entryId: "entry_1" }
  }), { id: "entry_1" });
  assert.deepEqual(await catalog.executeContract({
    kind: "query", name: "entry.lookup.find-by-names", version: 1,
    message: { names: ["示例公司"] }
  }), [{ title: "示例公司" }]);
  assert.deepEqual(await catalog.executeContract({
    kind: "query", name: "entry.lookup.search", version: 1,
    message: { query: "示例", options: { limit: 5 } }
  }), [{ title: "示例", limit: 5 }]);
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "entry.regenerate",
    version: 1,
    message: { entryId: "entry_1" },
    context: { traceId: "trace_1" }
  }), { ok: true, entryId: "entry_1" });
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "entry.delete",
    version: 1,
    message: { entryId: "entry_2" }
  }), { ok: true });
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "entry.source-ref.remove",
    version: 1,
    message: { entryId: "entry_1", sourceId: "source_1" }
  }), { ok: true });
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "entry.source-warning.ignore",
    version: 1,
    message: { entryId: "entry_1", sourceId: "source_2" }
  }), { ok: true });
  assert.deepEqual(calls, [
    ["auto-fix", "draft_3"],
    ["publish", "draft_1"],
    ["archive", "draft_2"],
    ["regenerate", "entry_1", "trace_1"],
    ["delete", "entry_2"],
    ["remove-source", "source_1"],
    ["ignore-source", "source_2"]
  ]);
  assert.deepEqual(catalog.describeContracts().map((contract) => contract.name), [
    "entry.archive-draft",
    "entry.auto-fix-draft",
    "entry.create",
    "entry.delete",
    "entry.publish",
    "entry.regenerate",
    "entry.source-ref.remove",
    "entry.source-warning.ignore",
    "entry.update",
    "entry.version.restore-field",
    "entry.version.restore",
    "entry.detail",
    "entry.directory.company-root",
    "entry.directory.page",
    "entry.directory.summary",
    "entry.draft-detail",
    "entry.lookup.find-by-names",
    "entry.lookup.get",
    "entry.lookup.search",
    "entry.review-drafts.list",
    "entry.version.compare",
    "entry.version.get",
    "entry.version.list"
  ]);
});
