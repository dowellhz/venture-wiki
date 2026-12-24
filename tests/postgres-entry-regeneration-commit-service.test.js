"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresEntryRegenerationCommitService
} = require("../storage/postgres/entry/postgres-entry-regeneration-commit-service.js");

test("deleted regeneration target retains a retryable draft and new source", async () => {
  const writes = [];
  const client = { query: async sql => {
    const text = String(sql);
    if (text.includes("SELECT revision FROM wiki_entries")) return { rows: [] };
    if (text.includes("SELECT id FROM wiki_sources_core")) return { rows: [] };
    return { rows: [] };
  } };
  const service = createService(client, writes);

  const result = await service.commitRegenerationDraftState({
    entry: { id: "deleted_entry" },
    expectedEntryRevision: 2,
    sources: [{ id: "new_source" }],
    draft: { id: "visible_draft" },
    pipelineItem: { id: "retry_pipeline" }
  });

  assert.equal(result.code, "ENTRY_REVISION_CONFLICT");
  assert.equal(result.actualRevision, null);
  assert.equal(result.retainedDraftId, "visible_draft");
  assert.deepEqual(writes.map(item => item[0]), ["source", "draft", "pipeline"]);
  assert.equal(writes[1][1].regenerationRetention.status, "entry_revision_conflict");
  assert.equal(writes[1][1].regenerationRetention.actualEntryRevision, null);
  assert.equal(writes[2][1].status, "待重试");
  assert.equal(writes[2][1].retainedDraftId, "visible_draft");
});

test("regeneration artifact failure rolls back and returns a failed Result", async () => {
  const statements = [];
  const client = { query: async sql => {
    const text = String(sql).trim();
    statements.push(text);
    if (text.includes("SELECT revision FROM wiki_entries")) return { rows: [{ revision: 3 }] };
    return { rows: [] };
  } };
  const service = createPostgresEntryRegenerationCommitService({
    withClient: async run => run(client),
    prepareEntryForStorage: async entry => ({ entry }),
    upsertEntryWithClient: async () => {},
    upsertIndustryReportWithClient: async () => {},
    upsertSourceWithClient: async () => {},
    upsertDraftWithClient: async () => { throw new Error("draft write failed"); },
    upsertPipelineItemWithClient: async () => {}
  });

  const result = await service.commitRegenerationDraftState({
    entry: { id: "entry" },
    expectedEntryRevision: 3,
    draft: { id: "draft" },
    pipelineItem: { id: "pipeline" }
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, "draft write failed");
  assert.equal(statements.at(-1), "ROLLBACK");
  assert.equal(statements.includes("COMMIT"), false);
});

function createService(client, writes) {
  return createPostgresEntryRegenerationCommitService({
    withClient: async run => run(client),
    prepareEntryForStorage: async entry => ({ entry }),
    upsertEntryWithClient: async (_tx, entry) => writes.push(["entry", entry]),
    upsertIndustryReportWithClient: async () => {},
    upsertSourceWithClient: async (_tx, source) => writes.push(["source", source]),
    upsertDraftWithClient: async (_tx, draft) => writes.push(["draft", draft]),
    upsertPipelineItemWithClient: async (_tx, item) => writes.push(["pipeline", item])
  });
}
