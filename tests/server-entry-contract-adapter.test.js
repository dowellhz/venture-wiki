"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createEntryContractAdapter } = require("../server/server-entry-contract-adapter.js");

test("Entry contract adapter maps workflow and version API calls to versioned contracts", async () => {
  const calls = [];
  const adapter = createEntryContractAdapter({
    applicationModuleCatalog: {
      executeContract: async (request) => {
        calls.push(request);
        return { ok: true, contract: request.name };
      }
    }
  });

  await adapter.autoFixDraft({ draftId: "draft-1", actor: "飞书自动建档" });
  await adapter.approveDraft({ draftId: "draft-1", reviewer: "飞书自动建档" });
  await adapter.removeEntrySourceRef({ entryId: "entry-1", sourceId: "source-1" });
  await adapter.ignoreEntrySourceWarning({ entryId: "entry-1", sourceId: "source-2" });
  await adapter.rejectDraft({ draftId: "draft-2" });
  await adapter.deleteEntry({ entryId: "entry-2" });
  const executionContext = { signal: new AbortController().signal };
  await adapter.regenerateEntryDraft({ entryId: "entry-3" }, executionContext);
  await adapter.createEntry({ entry: { id: "entry-4" } });
  await adapter.updateEntry({ entryId: "entry-4", patch: { summary: "updated" } });
  await adapter.listEntryVersions("entry-4", { limit: 10, offset: 2 });
  await adapter.getEntryVersion("version-1");
  await adapter.compareEntryVersion("version-1");
  await adapter.restoreEntryVersion({ versionId: "version-1" });
  await adapter.restoreEntryVersionField({ versionId: "version-1", field: "summary" });
  await adapter.readDraftDetail("draft-1");
  await adapter.listReviewDrafts();
  await adapter.readDirectorySummary();
  await adapter.readDirectoryPage({ type: "行业", page: 2 });
  await adapter.readDirectoryCompanyRoot({ pageSize: 100 });

  assert.deepEqual(calls, [
    command("entry.auto-fix-draft", { draftId: "draft-1", actor: "飞书自动建档" }),
    command("entry.publish", { draftId: "draft-1", reviewer: "飞书自动建档" }),
    command("entry.source-ref.remove", { entryId: "entry-1", sourceId: "source-1" }),
    command("entry.source-warning.ignore", { entryId: "entry-1", sourceId: "source-2" }),
    command("entry.archive-draft", { draftId: "draft-2" }),
    command("entry.delete", { entryId: "entry-2" }),
    { ...command("entry.regenerate", { entryId: "entry-3" }), context: executionContext },
    command("entry.create", { entry: { id: "entry-4" } }),
    command("entry.update", { entryId: "entry-4", patch: { summary: "updated" } }),
    query("entry.version.list", { entryId: "entry-4", limit: 10, offset: 2 }),
    query("entry.version.get", { versionId: "version-1" }),
    query("entry.version.compare", { versionId: "version-1" }),
    command("entry.version.restore", { versionId: "version-1" }),
    command("entry.version.restore-field", { versionId: "version-1", field: "summary" }),
    query("entry.draft-detail", { draftId: "draft-1" }),
    query("entry.review-drafts.list", {}),
    query("entry.directory.summary", {}),
    query("entry.directory.page", { type: "行业", page: 2 }),
    query("entry.directory.company-root", { pageSize: 100 })
  ]);
});

test("Entry contract adapter fails closed without a module catalog", () => {
  assert.throws(
    () => createEntryContractAdapter(),
    /requires an application module catalog/
  );
});

function command(name, message) {
  return { kind: "command", name, version: 1, message };
}

function query(name, message) {
  return { kind: "query", name, version: 1, message };
}
