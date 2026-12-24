"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createPostgresEntryCommitStore } = require("../storage/postgres/postgres-entry-commit-store.js");

test("company commit selects lightweight duplicate candidates before loading one full entry", async () => {
  const queries = [];
  const existing = {
    id: "company_existing",
    title: "示例科技有限公司",
    type: "公司",
    status: "已发布",
    companyAliases: ["示例科技"],
    sections: { 公司简介: "保留正文" }
  };
  const client = {
    query: async (sql, params = []) => {
      const text = String(sql || "");
      queries.push({ sql: text, params });
      if (text.includes("AS candidate")) {
        return { rows: [{ candidate: {
          id: existing.id,
          title: existing.title,
          type: existing.type,
          status: existing.status,
          companyAliases: existing.companyAliases
        } }] };
      }
      if (text.includes("SELECT data FROM wiki_entries WHERE id")) return { rows: [{ data: existing }] };
      return { rows: [] };
    }
  };
  let writtenEntry = null;
  const store = createPostgresEntryCommitStore({
    withClient: async (run) => run(client),
    readEntryById: async () => null,
    readSourcesByIds: async () => [],
    prepareEntryForStorage: async (entry) => ({ entry, industryReport: null }),
    upsertEntryWithClient: async (_client, entry) => { writtenEntry = entry; },
    upsertIndustryReportWithClient: async () => {},
    upsertSourceWithClient: async () => {},
    upsertDraftWithClient: async () => {},
    upsertPipelineItemWithClient: async () => {},
    stableHash: () => "",
    dateOrNull: () => null
  });

  const result = await store.commitApprovedDraftState({
    draftId: "draft_1",
    entry: { id: "company_new", title: "示例科技", type: "公司", status: "已发布", summary: "新摘要" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.mergedIntoEntryId, "company_existing");
  assert.equal(writtenEntry.id, "company_existing");
  assert.equal(writtenEntry.sections.公司简介, "保留正文");
  const candidateQuery = queries.find((item) => item.sql.includes("AS candidate"));
  assert.ok(candidateQuery);
  assert.doesNotMatch(candidateQuery.sql, /SELECT\s+data\s+FROM wiki_entries/i);
  assert.deepEqual(queries.find((item) => item.sql.includes("SELECT data FROM wiki_entries WHERE id"))?.params, ["company_existing"]);
  assert.equal(queries.some((item) => item.sql.includes("wiki_entry_delete_tombstones")), false,
    "an existing authoritative company is merged without consulting a stale deletion marker");
});

test("entry record batch commit writes related entries in one transaction", async () => {
  const transactionCalls = [];
  const writes = [];
  const client = { query: async () => ({ rows: [] }) };
  const store = createPostgresEntryCommitStore({
    withClient: async (run) => run(client),
    readEntryById: async () => null,
    readSourcesByIds: async () => [],
    prepareEntryForStorage: async (entry) => ({ entry: { ...entry, prepared: true }, industryReport: null }),
    upsertEntryWithClient: async (tx, entry) => {
      assert.equal(tx, client);
      writes.push(entry);
    },
    upsertIndustryReportWithClient: async () => {},
    upsertSourceWithClient: async () => {},
    upsertDraftWithClient: async () => {},
    upsertPipelineItemWithClient: async () => {},
    stableHash: () => "",
    dateOrNull: () => null
  });
  client.query = async (sql) => {
    transactionCalls.push(String(sql).trim());
    return { rows: [] };
  };

  const result = await store.commitEntryRecords([
    { id: "person_1", type: "人物" },
    { id: "company_1", type: "公司" }
  ]);

  assert.equal(result.ok, true);
  assert.deepEqual(result.entryIds, ["person_1", "company_1"]);
  assert.deepEqual(writes.map((entry) => [entry.id, entry.prepared]), [
    ["person_1", true],
    ["company_1", true]
  ]);
  assert.deepEqual(transactionCalls, ["BEGIN", "COMMIT"]);
});

test("regeneration draft commit requires and advances the expected entry revision", async () => {
  const writes = [];
  const client = { query: async (sql) => {
    const text = String(sql);
    if (text.includes("SELECT revision FROM wiki_entries")) return { rows: [{ revision: "7" }] };
    return { rows: [] };
  } };
  const store = createPostgresEntryCommitStore({
    withClient: async run => run(client),
    prepareEntryForStorage: async entry => ({ entry }),
    upsertEntryWithClient: async (_tx, entry) => writes.push(["entry", entry.id]),
    upsertIndustryReportWithClient: async () => {},
    upsertSourceWithClient: async (_tx, source) => writes.push(["source", source.id]),
    upsertDraftWithClient: async (_tx, draft) => writes.push(["draft", draft.id]),
    upsertPipelineItemWithClient: async (_tx, item) => writes.push(["pipeline", item.id]),
    stableHash: () => "hash",
    dateOrNull: () => null
  });

  const result = await store.commitRegenerationDraftState({
    entry: { id: "entry_1" },
    expectedEntryRevision: 7,
    sources: [{ id: "source_1" }],
    draft: { id: "draft_1" },
    pipelineItem: { id: "pipeline_1" }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(writes, [
    ["entry", "entry_1"],
    ["source", "source_1"],
    ["draft", "draft_1"],
    ["pipeline", "pipeline_1"]
  ]);
});

test("regeneration revision conflict retains visible artifacts without overwriting existing records", async () => {
  const statements = [];
  const writes = [];
  const client = { query: async (sql) => {
    const text = String(sql).trim();
    statements.push(text);
    if (text.includes("SELECT revision FROM wiki_entries")) return { rows: [{ revision: 8 }] };
    if (text.includes("SELECT id FROM wiki_sources_core")) return { rows: [{ id: "source_existing" }] };
    return { rows: [] };
  } };
  const store = createPostgresEntryCommitStore({
    withClient: async run => run(client),
    prepareEntryForStorage: async entry => ({ entry }),
    upsertEntryWithClient: async () => writes.push(["entry"]),
    upsertIndustryReportWithClient: async () => {},
    upsertSourceWithClient: async (_tx, source) => writes.push(["source", source.id]),
    upsertDraftWithClient: async (_tx, draft) => writes.push(["draft", draft.id, draft.regenerationRetention]),
    upsertPipelineItemWithClient: async (_tx, item) => writes.push(["pipeline", item.id, item.status, item.retryable]),
    stableHash: () => "hash",
    dateOrNull: () => null
  });

  const result = await store.commitRegenerationDraftState({
    entry: { id: "entry_1", summary: "stale" },
    expectedEntryRevision: 7,
    sources: [{ id: "source_existing", parsedText: "stale" }, { id: "source_new", parsedText: "retained" }],
    draft: { id: "draft_retained", sourceIds: ["source_existing", "source_new"] },
    pipelineItem: { id: "pipeline_retained" }
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "ENTRY_REVISION_CONFLICT");
  assert.equal(result.expectedRevision, 7);
  assert.equal(result.actualRevision, 8);
  assert.equal(result.retainedDraftId, "draft_retained");
  assert.equal(result.contentRetained, true);
  assert.deepEqual(writes, [
    ["source", "source_new"],
    ["draft", "draft_retained", {
      status: "entry_revision_conflict",
      reason: "条目在重新生成期间已更新，本次草稿已保留，请基于最新版本重试。",
      retryable: true,
      expectedEntryRevision: 7,
      actualEntryRevision: 8
    }],
    ["pipeline", "pipeline_retained", "待重试", true]
  ]);
  assert.equal(statements.at(-1), "COMMIT");
});

test("regeneration draft commit rejects calls without a read revision", async () => {
  let connected = false;
  const store = createPostgresEntryCommitStore({
    withClient: async () => { connected = true; }
  });
  const result = await store.commitRegenerationDraftState({
    entry: { id: "entry_1" },
    draft: { id: "draft_1" },
    pipelineItem: { id: "pipeline_1" }
  });
  assert.equal(result.code, "ENTRY_REVISION_REQUIRED");
  assert.equal(connected, false);
});


test("publication rolls back all writes when ownership expires after its initial check", async () => {
  const statements = [];
  let checks = 0;
  const client = { query: async sql => {
    statements.push(sql.trim());
    if (sql.includes("execution_owner")) return { rows: ++checks === 1 ? [{ id: "job" }] : [] };
    if (sql.includes("INSERT INTO wiki_jobs")) {
      return { rows: [{ job_type: "entry-publication-effects", same_payload: true }] };
    }
    return { rows: [] };
  } };
  const store = createPostgresEntryCommitStore({
    withClient: async run => run(client),
    prepareEntryForStorage: async entry => ({ entry }),
    upsertEntryWithClient: async tx => tx.query("write entry"),
    stableHash: () => "effect"
  });
  const result = await store.commitApprovedDraftState({
    draftId: "draft", entry: { id: "entry" },
    executionLease: { jobId: "job", leaseId: "lease" },
    publicationEffects: { version: 1, effects: [] }
  });
  assert.equal(result.code, "JOB_EXECUTION_LEASE_LOST");
  assert.equal(checks, 2);
  assert.ok(statements.includes("write entry"));
  assert.ok(statements.some(sql => sql.includes("INSERT INTO wiki_jobs")));
  assert.equal(statements.at(-1), "ROLLBACK");
  assert.equal(statements.includes("COMMIT"), false);
});
