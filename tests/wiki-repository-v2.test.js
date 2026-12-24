const assert = require("node:assert/strict");
const test = require("node:test");
const { createWikiRepositoryV2 } = require("../repositories/wiki-repository-v2.js");

test("WikiRepositoryV2 delegates entity methods to local Postgres operations", async () => {
  const calls = [];
  const store = {
    isEnabled: () => true,
    readEntryById: async (entryId) => {
      calls.push(["readEntryById", entryId]);
      return { id: entryId, title: "Entry" };
    },
    readEntriesByType: async (entryType) => {
      calls.push(["readEntriesByType", entryType]);
      return [{ id: "company_1", type: entryType }];
    },
    deleteEntryRecord: async (entryId) => {
      calls.push(["deleteEntryRecord", entryId]);
      return { ok: true, entryId };
    },
    recordEntryVersionAndUpdatePointer: async ({ entry, reason }) => {
      calls.push(["recordEntryVersionAndUpdatePointer", entry.id, reason]);
      return { ok: true, id: "version_1", entryId: entry.id, versionNo: 1 };
    },
    readSourceById: async (sourceId) => {
      calls.push(["readSourceById", sourceId]);
      return { id: sourceId, title: "Source" };
    },
    readDraftById: async (draftId) => {
      calls.push(["readDraftById", draftId]);
      return { id: draftId, title: "Draft" };
    },
    writeDraftRecord: async (draft) => {
      calls.push(["writeDraftRecord", draft.id]);
      return { ok: true, draftId: draft.id };
    },
    readDraftApprovalContext: async (draft) => {
      calls.push(["readDraftApprovalContext", draft.id]);
      return { entries: [{ id: "entry_context" }], drafts: [], sources: [], pipeline: [] };
    },
    readIngestContext: async (query) => {
      calls.push(["readIngestContext", query.entryType]);
      return { entries: [], drafts: [], sources: [], pipeline: [], draftCount: 2 };
    },
    upsertJob: async (job) => {
      calls.push(["upsertJob", job.id]);
      return job;
    }
  };
  const repo = createWikiRepositoryV2({ postgresWikiStore: store });

  assert.deepEqual(await repo.entries.getById("entry_1"), { id: "entry_1", title: "Entry" });
  assert.equal(repo.entries.upsert, undefined);
  assert.deepEqual(await repo.entries.listByType("公司"), [{ id: "company_1", type: "公司" }]);
  assert.equal(repo.entries.commitMany, undefined);
  assert.deepEqual(await repo.entries.delete("entry_1"), { ok: true, entryId: "entry_1" });
  assert.deepEqual(await repo.entries.recordVersionAndUpdatePointer({ entry: { id: "entry_1" }, reason: "test" }), {
    ok: true,
    id: "version_1",
    entryId: "entry_1",
    versionNo: 1
  });
  assert.deepEqual(await repo.sources.getById("src_1"), { id: "src_1", title: "Source" });
  assert.deepEqual(await repo.drafts.getById("draft_1"), { id: "draft_1", title: "Draft" });
  assert.deepEqual(await repo.drafts.upsert({ id: "draft_1" }), { ok: true, draftId: "draft_1" });
  assert.deepEqual((await repo.drafts.readApprovalContext({ id: "draft_1" })).entries, [{ id: "entry_context" }]);
  assert.equal((await repo.ingest.readContext({ entryType: "公司" })).draftCount, 2);
  assert.deepEqual(await repo.jobs.upsert({ id: "job_1" }), { id: "job_1" });
  assert.deepEqual(calls, [
    ["readEntryById", "entry_1"],
    ["readEntriesByType", "公司"],
    ["deleteEntryRecord", "entry_1"],
    ["recordEntryVersionAndUpdatePointer", "entry_1", "test"],
    ["readSourceById", "src_1"],
    ["readDraftById", "draft_1"],
    ["writeDraftRecord", "draft_1"],
    ["readDraftApprovalContext", "draft_1"],
    ["readIngestContext", "公司"],
    ["upsertJob", "job_1"]
  ]);
});

test("WikiRepositoryV2 fails explicitly instead of falling back to full state", async () => {
  const repo = createWikiRepositoryV2({
    postgresWikiStore: {
      isEnabled: () => false,
      readState: async () => {
        throw new Error("full state should not be called");
      }
    }
  });

  await assert.rejects(() => repo.entries.getById("entry_1"), /requires Postgres/);
});

test("WikiRepositoryV2 reports missing local operations", async () => {
  const repo = createWikiRepositoryV2({
    postgresWikiStore: {
      isEnabled: () => true
    }
  });

  await assert.rejects(() => repo.drafts.commitApproval({ draftId: "draft_1" }), /method not implemented: commitApprovedDraftState/);
});

test("WikiRepositoryV2 transaction wrapper exposes the underlying client", async () => {
  const client = { id: "client_1" };
  const repo = createWikiRepositoryV2({
    postgresWikiStore: {
      isEnabled: () => true,
      withClient: async (callback) => callback(client)
    }
  });

  const result = await repo.withTransaction(async (tx) => ({ ok: true, clientId: tx.id }));

  assert.deepEqual(result, { ok: true, clientId: "client_1" });
});

test("WikiRepositoryV2 commits ingest results through local operation", async () => {
  const calls = [];
  const repo = createWikiRepositoryV2({
    postgresWikiStore: {
      isEnabled: () => true,
      commitIngestResultState: async (payload) => {
        calls.push(payload);
        return {
          ok: true,
          sourceId: payload.source?.id || "",
          draftId: payload.draft?.id || "",
          pipelineItemId: payload.pipelineItem?.id || ""
        };
      }
    }
  });

  const result = await repo.ingest.commitResults([
    { source: { id: "src1" }, draft: { id: "draft1" }, pipelineItem: { id: "pipe1" } },
    { duplicateSource: true, source: { id: "src_duplicate" } },
    { skipped: true }
  ]);

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { source: { id: "src1" }, draft: { id: "draft1" }, pipelineItem: { id: "pipe1" } });
  assert.deepEqual(result.results, [
    { ok: true, sourceId: "src1", draftId: "draft1", pipelineItemId: "pipe1" },
    { ok: true, skipped: true },
    { ok: true, skipped: true }
  ]);
});

test("ingest retention passes only the publication input associated with its draft", async () => {
  const calls = [], publicationInput = { draftId: "d1", entry: { id: "entry" } };
  const repo = createWikiRepositoryV2({ postgresWikiStore: { commitIngestResultState: async payload => { calls.push(payload); return { ok: true }; } } });
  await repo.ingest.commitResults([{ draft: { id: "d1" } }, { draft: { id: "d2" } }], {
    executionLease: { jobId: "j", leaseId: "l" }, publicationInputs: { d1: publicationInput }
  });
  assert.equal(calls[0].publicationInput, publicationInput);
  assert.equal(calls[1].publicationInput, undefined);
  assert.deepEqual(calls[0].executionLease, { jobId: "j", leaseId: "l" });
});
