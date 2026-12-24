"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createPostgresDraftStore } = require("../storage/postgres/postgres-draft-record-access.js");

test("latest company draft reader filters by exact title and quality profile", async () => {
  const queries = [];
  const draft = { id: "draft_radar", title: "测试公司", type: "公司", qualityProfile: "financing_radar" };
  const store = createPostgresDraftStore({
    query: async (sql, params = []) => {
      queries.push({ sql: String(sql || ""), params });
      return { rows: [{ data: draft }] };
    }
  });

  const result = await store.readLatestCompanyDraftByTitle("测试公司", "financing_radar");

  assert.equal(result.id, "draft_radar");
  assert.deepEqual(queries[0].params, ["测试公司", "financing_radar"]);
  assert.match(queries[0].sql, /draft_type = '公司'/);
  assert.match(queries[0].sql, /qualityProfile/);
  assert.match(queries[0].sql, /synced_at DESC/);
  assert.match(queries[0].sql, /executionRetention,status.*<> 'superseded'/);
});

test("draft reader exposes the storage content hash as an optimistic revision", async () => {
  const store = createPostgresDraftStore({
    query: async () => ({ rows: [{ data: { id: "draft_1", title: "草稿" }, content_hash: "draft-hash-1" }] })
  });

  const draft = await store.readDraftById("draft_1");

  assert.equal(draft.draftRevision, "draft-hash-1");
});

test("draft removal archives the record without deleting content", async () => {
  const queries = [];
  const client = {
    query: async (sql) => {
      const text = String(sql || "");
      queries.push(text);
      if (text.includes("FROM wiki_drafts") && text.includes("FOR UPDATE")) {
        return { rows: [{ data: { id: "draft_1", title: "保留草稿", type: "公司", summary: "正文" }, content_hash: "revision_1" }] };
      }
      return { rows: [] };
    }
  };
  const store = createPostgresDraftStore({
    query: async () => ({ rows: [] }),
    withClient: async (run) => run(client),
    upsertSourceWithClient: async () => {},
    upsertPipelineItemWithClient: async () => {},
    stableHash: () => "hash",
    dateOrNull: () => null
  });

  const result = await store.rejectDraftRecord({
    draftId: "draft_1",
    expectedDraftRevision: "revision_1",
    archivedAt: "2026-08-14T00:00:00.000Z"
  });

  assert.equal(result.ok, true);
  assert.equal(result.draft.lifecycleStatus, "已归档");
  assert.equal(result.draft.summary, "正文");
  assert.equal(result.draft.archiveReason, "manual-review-dismissed");
  assert.equal(queries.some((sql) => /DELETE FROM wiki_drafts/i.test(sql)), false);
  assert.equal(queries.some((sql) => /INSERT INTO wiki_drafts/i.test(sql)), true);
  assert.deepEqual(result.cleanupJobs, []);
});

test("scheduled archival locks the current draft before preserving an archived snapshot", async () => {
  const queries = [];
  const client = {
    query: async (sql) => {
      const text = String(sql || "");
      queries.push(text);
      if (text.includes("FOR UPDATE")) {
        return { rows: [{ data: { id: "draft_old", title: "旧草稿", type: "行业", summary: "保留正文" }, content_hash: "revision_old" }] };
      }
      return { rows: [] };
    }
  };
  const store = createPostgresDraftStore({
    query: async () => ({ rows: [] }),
    withClient: async (run) => run(client),
    stableHash: () => "hash",
    dateOrNull: () => null
  });

  const result = await store.archiveDraftRecord({
    draftId: "draft_old",
    expectedDraftRevision: "revision_old",
    archivedAt: "2026-08-14T00:00:00.000Z",
    archiveReason: "draft-review-retention-expired",
    patch: { reviewRetention: { maxAgeDays: 7 } }
  });

  assert.equal(result.ok, true);
  assert.equal(result.draft.lifecycleStatus, "已归档");
  assert.equal(result.draft.summary, "保留正文");
  assert.equal(result.draft.reviewRetention.maxAgeDays, 7);
  assert.equal(queries.some((sql) => /FOR UPDATE/.test(sql)), true);
  assert.equal(queries.some((sql) => /INSERT INTO wiki_drafts/i.test(sql)), true);
});

test("draft archival rejects a stale revision without changing the retained draft", async () => {
  const queries = [];
  const client = {
    query: async (sql) => {
      const text = String(sql || "");
      queries.push(text.trim());
      if (text.includes("FOR UPDATE")) {
        return { rows: [{
          data: { id: "draft_old", title: "并发更新后的草稿", lifecycleStatus: "待审核" },
          content_hash: "revision_new"
        }] };
      }
      return { rows: [] };
    }
  };
  const store = createPostgresDraftStore({
    query: async () => ({ rows: [] }),
    withClient: async (run) => run(client),
    stableHash: () => "hash",
    dateOrNull: () => null
  });

  const result = await store.archiveDraftRecord({
    draftId: "draft_old",
    expectedDraftRevision: "revision_stale"
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "DRAFT_REVISION_CONFLICT");
  assert.equal(result.staleWriteRejected, true);
  assert.equal(queries.some((sql) => /INSERT INTO wiki_drafts/i.test(sql)), false);
  assert.equal(queries.at(-1), "ROLLBACK");
});

test("company draft approval loads one matching company and people without all company JSON", async () => {
  const queries = [];
  const draft = { id: "draft_1", title: "示例科技", type: "公司", sourceIds: [] };
  const taxonomy = [{ level1: "AI 与智能化", level2: ["大模型"] }];
  const store = createPostgresDraftStore({
    query: async (sql, params = []) => {
      const text = String(sql || "");
      queries.push({ sql: text, params });
      if (text.includes("FROM wiki_drafts")) return { rows: [{ data: draft }] };
      if (text.includes("AS candidate")) return { rows: [{ candidate: {
        id: "company_existing",
        title: "示例科技有限公司",
        type: "公司",
        status: "已发布",
        companyAliases: ["示例科技"]
      } }] };
      if (text.includes("WHERE id = $1 LIMIT 1")) {
        return { rows: [{ data: { id: "company_existing", title: "示例科技有限公司", type: "公司", status: "已发布" } }] };
      }
      if (text.includes("entry_type = '人物'")) {
        return { rows: [{ data: { id: "person_1", title: "张三", type: "人物" } }] };
      }
      return { rows: [] };
    },
    withClient: async (run) => run({ query: async () => ({ rows: [] }) }),
    readSourcesByIds: async () => [],
    readCompanyDirectoryTaxonomy: async () => taxonomy,
    upsertSourceWithClient: async () => {},
    upsertPipelineItemWithClient: async () => {},
    stableHash: () => "",
    dateOrNull: () => null
  });

  const state = await store.readDraftApprovalState("draft_1");
  const context = await store.readDraftApprovalContext(draft);

  assert.deepEqual(state.entries.map((entry) => entry.id), ["company_existing", "person_1"]);
  assert.deepEqual(state.companyTaxonomy, taxonomy);
  assert.deepEqual(context.entries.map((entry) => entry.id), ["company_existing", "person_1"]);
  assert.deepEqual(context.companyTaxonomy, taxonomy);
  assert.equal(queries.some((item) => item.sql.includes("entry_type IN ('公司', '人物')")), false);
  const candidateQuery = queries.find((item) => item.sql.includes("AS candidate"));
  assert.ok(candidateQuery);
  assert.doesNotMatch(candidateQuery.sql, /SELECT\s+data\s+FROM wiki_entries/i);
});

test("person draft approval loads only its resolved company context", async () => {
  const queries = [];
  const draft = {
    id: "draft_person",
    title: "孙天祥",
    type: "人物",
    sourceIds: [],
    personProfile: {
      currentCompanies: ["Analemma"],
      companyRelations: [{ companyEntryId: "company_1", companyName: "Analemma" }]
    }
  };
  const store = createPostgresDraftStore({
    query: async (sql, params = []) => {
      const text = String(sql || "");
      queries.push({ sql: text, params });
      if (text.includes("FROM wiki_drafts")) return { rows: [{ data: draft }] };
      if (text.includes("entry_type = '公司'")) {
        return { rows: [{ data: { id: "company_1", type: "公司", title: "Analemma" } }] };
      }
      if (text.includes("title = $1 AND entry_type = $2")) return { rows: [] };
      return { rows: [] };
    },
    withClient: async (run) => run({ query: async () => ({ rows: [] }) }),
    readSourcesByIds: async () => [],
    upsertSourceWithClient: async () => {},
    upsertPipelineItemWithClient: async () => {},
    stableHash: () => "",
    dateOrNull: () => null
  });

  const state = await store.readDraftApprovalState("draft_person");

  assert.deepEqual(state.entries.map((entry) => entry.id), ["company_1"]);
  assert.deepEqual(state.companyTaxonomy, []);
  const companyQuery = queries.find((item) => item.sql.includes("entry_type = '公司'"));
  assert.deepEqual(companyQuery.params, [["company_1"], ["Analemma"]]);
});

test("industry draft reaudit candidate reader selects preserved reports with bounded limit", async () => {
  const queries = [];
  const candidate = {
    id: "draft_industry",
    type: "行业",
    researchPlan: {
      autoPublishEligible: false,
      blockingReasons: ["行业研究证据审计服务不可用"]
    }
  };
  const store = createPostgresDraftStore({
    query: async (sql, params = []) => {
      queries.push({ sql: String(sql || ""), params });
      return { rows: [{ data: candidate }] };
    },
    withClient: async (run) => run({ query: async () => ({ rows: [] }) }),
    readSourcesByIds: async () => [],
    upsertSourceWithClient: async () => {},
    upsertPipelineItemWithClient: async () => {},
    stableHash: () => "",
    dateOrNull: () => null
  });

  const result = await store.readIndustryResearchDraftReauditCandidates(500);

  assert.deepEqual(result, [candidate]);
  assert.deepEqual(queries[0].params, [100]);
  assert.match(queries[0].sql, /draft_type = '行业'/);
  assert.match(queries[0].sql, /researchPlan,reaudit,retryable/);
  assert.match(queries[0].sql, /prospectus_analysis/);
});

test("financing radar draft reader selects only active profiled drafts with a bounded limit", async () => {
  const queries = [];
  const candidate = { id: "draft_radar", qualityProfile: "financing_radar" };
  const store = createPostgresDraftStore({
    query: async (sql, params = []) => {
      queries.push({ sql: String(sql || ""), params });
      return { rows: [{ data: candidate }] };
    }
  });

  const result = await store.readFinancingRadarDrafts(999);

  assert.deepEqual(result, [candidate]);
  assert.deepEqual(queries[0].params, [500]);
  assert.match(queries[0].sql, /qualityProfile.*financing_radar/s);
  assert.match(queries[0].sql, /lifecycleStatus/);
  assert.match(queries[0].sql, /jsonb_set\(data, '\{createdAt\}'/);
  assert.match(queries[0].sql, /ORDER BY created_at ASC NULLS LAST/);
  assert.match(queries[0].sql, /executionRetention,status.*<> 'superseded'/);
});

test("draft archival candidate reader covers every active draft type", async () => {
  const queries = [];
  const candidates = [{ id: "company" }, { id: "industry" }];
  const store = createPostgresDraftStore({
    query: async (sql, params = []) => {
      queries.push({ sql: String(sql || ""), params });
      return { rows: candidates.map((data, index) => ({ data, content_hash: `revision_${index + 1}` })) };
    }
  });

  const result = await store.readDraftArchivalCandidates(2000);

  assert.deepEqual(result, [
    { id: "company", draftRevision: "revision_1" },
    { id: "industry", draftRevision: "revision_2" }
  ]);
  assert.deepEqual(queries[0].params, [1000]);
  assert.match(queries[0].sql, /lifecycleStatus/);
  assert.match(queries[0].sql, /supersession,status/);
  assert.doesNotMatch(queries[0].sql, /qualityProfile.*financing_radar/s);
});
