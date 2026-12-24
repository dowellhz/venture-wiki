"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createEntryWriteRoutes } = require("../routes/entry-write-routes.js");

test("entry write routes use versioned Entry command ports", async () => {
  const calls = [];
  const responses = [];
  const routes = createEntryWriteRoutes({
    json: async (_res, payload) => { responses.push(payload); },
    readBodyJson: async (req) => req.body,
    entryMutationAuthorization: {
      authorizeManage: () => ({ ok: true, actor: "admin" }),
      authorizeDelete: async () => ({ ok: true, actor: "admin" })
    },
    entryWorkflowService: {
      autoFixDraft: async () => { throw new Error("concrete workflow must not be called"); },
      regenerateEntryDraft: async () => { throw new Error("concrete workflow must not be called"); },
      deleteEntry: async () => { throw new Error("concrete workflow must not be called"); },
      removeEntrySourceRef: async () => { throw new Error("concrete workflow must not be called"); },
      ignoreEntrySourceWarning: async () => { throw new Error("concrete workflow must not be called"); }
    },
    wikiLintService: { runLint: async () => ({ ok: true }) },
    readClientStateForResponse: async () => ({ entries: [] }),
    runCancelableJob: async (_jobId, run) => run({ traceId: "trace_1" }),
    executeEntryCommand: async (name, message, context) => {
      calls.push([name, message, context]);
      if (name === "entry.regenerate") return { ok: true, entryId: message.entryId, autoApproved: false };
      if (name === "entry.auto-fix-draft") return { ok: true, draftId: message.draftId };
      return { ok: true, deletedEntryId: message.entryId };
    }
  });

  await routes.handle(
    { method: "POST", body: { draftId: "draft_1" } }, {},
    new URL("http://localhost/api/drafts/auto-fix"),
    { currentUser: {} }
  );
  await routes.handle(
    { method: "POST", body: { entryId: "entry_1", jobId: "job_1" } }, {},
    new URL("http://localhost/api/entries/regenerate"),
    { currentUser: {} }
  );
  await routes.handle(
    { method: "POST", body: { entryId: "entry_2" } }, {},
    new URL("http://localhost/api/entries/delete"),
    { currentUser: {} }
  );
  await routes.handle(
    { method: "POST", body: { entryId: "entry_3", sourceId: "source_1" } }, {},
    new URL("http://localhost/api/entries/source-ref/remove"),
    { currentUser: {} }
  );
  await routes.handle(
    { method: "POST", body: { entryId: "entry_3", sourceId: "source_2" } }, {},
    new URL("http://localhost/api/entries/source-warning/ignore"),
    { currentUser: {} }
  );

  assert.deepEqual(calls.map(([name]) => name), [
    "entry.auto-fix-draft",
    "entry.regenerate",
    "entry.delete",
    "entry.source-ref.remove",
    "entry.source-warning.ignore"
  ]);
  assert.equal(calls[0][1].actor, "admin");
  assert.equal(calls[1][1].actor, "admin");
  assert.deepEqual(calls[1][2], { traceId: "trace_1" });
  assert.equal(calls[2][1].actor, "admin");
  assert.equal(calls[3][1].actor, "admin");
  assert.equal(calls[4][1].actor, "admin");
  assert.equal(responses.length, 5);
});

test("entry vector cleanup uses the injected Retrieval index port", async () => {
  const calls = [];
  const responses = [];
  const routes = createEntryWriteRoutes({
    json: async (_res, payload) => { responses.push(payload); },
    readBodyJson: async (req) => req.body,
    entryMutationAuthorization: {
      authorizeManage: () => ({ ok: true, actor: "admin" })
    },
    sourceIndexService: {
      deleteBySourceIdsIfUnreferenced: async (sourceIds) => {
        calls.push(sourceIds);
        return { ok: true, deleted: sourceIds };
      }
    },
    vectorStore: {
      deleteBySourceIdsIfUnreferenced: async () => {
        throw new Error("concrete vector store must not be called");
      }
    }
  });

  await routes.handle(
    { method: "POST", body: { sourceIds: ["source_1", "source_2"] } }, {},
    new URL("http://localhost/api/vector/delete-sources"),
    { currentUser: {} }
  );

  assert.deepEqual(calls, [["source_1", "source_2"]]);
  assert.deepEqual(responses, [{ ok: true, deleted: ["source_1", "source_2"] }]);
});
