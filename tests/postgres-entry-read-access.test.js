"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPostgresEntryReadStore,
  resolveCompanyGenerationStage
} = require("../storage/postgres/postgres-entry-read-access.js");

test("postgres entry reader queries only person status candidates", async () => {
  const calls = [];
  const store = createPostgresEntryReadStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ data: { id: "person_1", type: "人物", title: "Ada" } }] };
    }
  });

  const entries = await store.readPersonStatusEntries({
    personIds: ["person_1", "person_1", ""],
    companyNames: ["Acme AI", "Acme AI"],
    limit: 500
  });

  assert.equal(entries[0].title, "Ada");
  assert.match(calls[0].sql, /entry_type = '人物'/);
  assert.deepEqual(calls[0].params, [["person_1"], ["acme ai"], 100]);
});

test("postgres entry reader skips empty person status lookups", async () => {
  const store = createPostgresEntryReadStore({
    query: async () => assert.fail("empty lookup should not query Postgres")
  });

  assert.deepEqual(await store.readPersonStatusEntries(), []);
});

test("postgres entry reader limits full records to one requested type", async () => {
  const calls = [];
  const store = createPostgresEntryReadStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ data: { id: "person_1", type: "人物" } }] };
    }
  });

  assert.deepEqual(await store.readEntriesByType("人物"), [{ id: "person_1", type: "人物" }]);
  assert.match(calls[0].sql, /WHERE entry_type = \$1/);
  assert.deepEqual(calls[0].params, ["人物"]);
  assert.deepEqual(await store.readEntriesByType(""), []);
  assert.equal(calls.length, 1);
});

test("postgres entry reader returns company similarity candidates with directory categories", async () => {
  const store = createPostgresEntryReadStore({
    query: async (sql) => {
      assert.match(sql, /wiki_entry_directory_categories/);
      return { rows: [{
        data: { id: "company_1", title: "测试公司", type: "公司" },
        directory_categories: [{ level1: "AI", level2: "AIGC" }],
        directory_category_text: "AI / AIGC"
      }] };
    }
  });

  assert.deepEqual(await store.readCompanySimilarityEntries(), [{
    id: "company_1",
    title: "测试公司",
    type: "公司",
    sections: { 投资领域: "AI / AIGC" },
    companyIntroData: {
      basicInfo: {
        投资领域: "AI / AIGC",
        所属行业: "AI / AIGC"
      }
    },
    directoryCategories: [{ level1: "AI", level2: "AIGC" }],
    directoryCategoryText: "AI / AIGC",
    directoryCategoryHash: "",
    directoryCategoryStatus: "classified"
  }]);
});

test("postgres entry reader projects the authoritative category into company detail", async () => {
  const store = createPostgresEntryReadStore({
    query: async (sql, params) => {
      assert.deepEqual(params, ["company_1"]);
      if (/FROM wiki_entries/.test(sql)) {
        return { rows: [{ data: {
          id: "company_1",
          title: "测试公司",
          type: "公司",
          sections: { 投资领域: "正文自由文本" },
          companyIntroData: { basicInfo: { 所属行业: "旧行业" } }
        } }] };
      }
      assert.match(sql, /wiki_entry_directory_categories/);
      return { rows: [{
        directory_categories: [
          { level1: "AI 与智能化", level2: "AI Infra" },
          { level1: "企业服务", level2: "SaaS" }
        ],
        directory_category_text: "AI 与智能化 / AI Infra；企业服务 / SaaS"
      }] };
    }
  });

  const entry = await store.readEntryById("company_1");

  assert.equal(entry.sections.投资领域, "AI 与智能化 / AI Infra");
  assert.equal(entry.companyIntroData.basicInfo.投资领域, "AI 与智能化 / AI Infra");
  assert.equal(entry.companyIntroData.basicInfo.所属行业, "AI 与智能化 / AI Infra");
  assert.deepEqual(entry.directoryCategories, [
    { level1: "AI 与智能化", level2: "AI Infra" }
  ]);
  assert.equal(entry.directoryCategoryText, "AI 与智能化 / AI Infra");
  assert.equal(entry.entryRevision, 0);
  assert.equal(entry.generationStage.code, "stable");
  assert.equal(entry.generationStage.label, "");
});

test("company detail generation stage exposes enrichment and repair progress", () => {
  assert.equal(resolveCompanyGenerationStage({}, [{ personProfile: { dataStatus: "enriching" } }]).code, "people_enrichment");
  assert.equal(resolveCompanyGenerationStage({ autoRemediation: { status: "scheduled" } }).code, "profile_warning_repair");
  assert.equal(resolveCompanyGenerationStage({ directoryCategoryStatus: "pending" }).code, "initial_published");
  assert.deepEqual(resolveCompanyGenerationStage({ directoryCategoryStatus: "classified" }), {
    code: "stable",
    label: ""
  });
});

test("postgres entry reader returns a lightweight company similarity corpus version", async () => {
  let capturedSql = "";
  const store = createPostgresEntryReadStore({
    query: async (sql) => {
      capturedSql = String(sql || "");
      return { rows: [{ corpus_version: "581:2026-07-18 10:00:00+08:581:2026-07-18 09:00:00+08" }] };
    }
  });

  assert.equal(
    await store.readCompanySimilarityCorpusVersion(),
    "581:2026-07-18 10:00:00+08:581:2026-07-18 09:00:00+08"
  );
  assert.match(capturedSql, /COUNT\(\*\)/);
  assert.match(capturedSql, /COUNT\(category\.entry_id\)/);
  assert.match(capturedSql, /MAX\(entry\.updated_at\)/);
  assert.match(capturedSql, /MAX\(category\.updated_at\)/);
  assert.doesNotMatch(capturedSql, /entry\.data/);
});

test("postgres entry reader hydrates the authoritative directory classification for relation projection", async () => {
  const calls = [];
  const store = createPostgresEntryReadStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes("FROM wiki_entries")) {
        return { rows: [{ data: {
          id: "company_1",
          title: "测试公司",
          type: "公司",
          directoryCategoryClassification: {
            categories: [{ level1: "旧分类", level2: "旧细分" }]
          }
        } }] };
      }
      return { rows: [{
        categories: [{ level1: "AI 与智能化", level2: "具身智能" }],
        taxonomy_hash: "taxonomy_v2",
        updated_at: "2026-07-17T01:00:00.000Z"
      }] };
    }
  });

  const entry = await store.readEntryRelationProjectionInput("company_1");

  assert.deepEqual(entry.directoryCategoryClassification, {
    categories: [{ level1: "AI 与智能化", level2: "具身智能" }],
    taxonomyHash: "taxonomy_v2",
    updatedAt: "2026-07-17T01:00:00.000Z",
    source: "wiki_entry_directory_categories"
  });
  assert.match(calls[1].sql, /wiki_entry_directory_categories/);
  assert.deepEqual(calls[1].params, ["company_1"]);
});

test("postgres entry relation projection reader does not query company categories for people", async () => {
  let queries = 0;
  const store = createPostgresEntryReadStore({
    query: async () => {
      queries += 1;
      return { rows: [{ data: { id: "person_1", title: "张三", type: "人物" } }] };
    }
  });

  assert.equal((await store.readEntryRelationProjectionInput("person_1")).type, "人物");
  assert.equal(queries, 1);
});

test("postgres entry reader projects company references without full entry JSON", async () => {
  const calls = [];
  const store = createPostgresEntryReadStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{
        id: "company_1",
        title: "Acme",
        entry_type: "公司",
        company_aliases: ["Acme Inc."],
        aliases: ["Acme AI"]
      }] };
    }
  });

  assert.deepEqual(await store.readCompanyEntryRefs(), [{
    id: "company_1",
    title: "Acme",
    type: "公司",
    companyAliases: ["Acme Inc."],
    aliases: ["Acme AI"]
  }]);
  assert.doesNotMatch(calls[0].sql, /SELECT\s+data\b/i);
  assert.match(calls[0].sql, /data->'companyAliases'/);
});

test("postgres text search includes object sections and structured person status", async () => {
  const calls = [];
  const store = createPostgresEntryReadStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [] };
    }
  });

  await store.searchEntriesByText("创新药", { limit: 8 });

  assert.match(calls[0].sql, /FROM wiki_search_documents/);
  assert.match(calls[0].sql, /search_text ILIKE/);
  assert.doesNotMatch(calls[0].sql, /FROM wiki_entries|jsonb_each_text/);
  assert.deepEqual(calls[0].params, ["%创新药%", 24]);
});

test("entry alias hydration selects IDs from search projections before reading full records", async () => {
  const calls = [];
  const store = createPostgresEntryReadStore({ query: async (sql, params) => {
    calls.push({ sql, params }); return { rows: [{ data: { id: "e1", title: "Acme", fullContent: true } }] };
  } });
  assert.deepEqual(await store.readEntriesByNames(["Acme"]), [{ id: "e1", title: "Acme", fullContent: true }]);
  assert.match(calls[0].sql, /WITH matches AS MATERIALIZED/);
  assert.match(calls[0].sql, /FROM wiki_search_documents/);
  assert.match(calls[0].sql, /JOIN wiki_entries entry ON entry.id = matches.resource_id/);
});

test("vector search resolves names and aliases from the search projection only", async () => {
  const store = createPostgresEntryReadStore({ query: async (sql, params) => {
    assert.match(sql, /SELECT data FROM matches/);
    assert.match(sql, /wiki_search_documents/);
    assert.match(sql, /aliases/);
    assert.doesNotMatch(sql, /wiki_entries/);
    assert.deepEqual(params, [["Acme"]]);
    return { rows: [{ data: { id: "a", title: "Acme" } }] };
  } });
  assert.deepEqual(await store.readEntriesByNames(["Acme", "Acme"], { projection: "search" }), [{ id: "a", title: "Acme" }]);
});

test("exact preview uses a bounded index key, rechecks the full title and separates both directories", async () => {
  let calls = 0;
  const store = createPostgresEntryReadStore({ query: async (sql, params) => {
    calls++;
    assert.match(sql, /left\(lower\(title\), 160\)/);
    assert.match(sql, /lower\(title\) = lower\(\$1::text\)/);
    assert.doesNotMatch(sql, /ilike|search_text/i);
    assert.deepEqual(params, ["100%_Match", 20]);
    return { rows: [
      { resource_type: "entry", data: { id: "a" } },
      { resource_type: "us_company", data: { id: "b" } }
    ] };
  } });
  assert.deepEqual(await store.searchExactWikiTitles(" "), { entries: [], companies: [] });
  assert.deepEqual(await store.searchExactWikiTitles(" 100%_Match ", { limit: 30 }),
    { entries: [{ id: "a" }], companies: [{ id: "b" }] });
  assert.equal(calls, 1);
});

test("person status ID lookup avoids iterating company profile arrays", async () => {
  const store = createPostgresEntryReadStore({
    query: async (sql, params) => {
      assert.deepEqual(params, [["p1"], 50]);
      assert.match(sql, /entry_type = '人物' AND id = ANY/);
      assert.doesNotMatch(sql, /jsonb_array_elements/);
      return { rows: [{ data: { id: "p1" } }] };
    }
  });
  assert.deepEqual(await store.readPersonStatusEntries({ personIds: ["p1"] }), [{ id: "p1" }]);
});
