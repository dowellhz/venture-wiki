const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresUsCompanyStore,
  dedupeCompaniesByName,
  normalizeCompanyNameForIdentity
} = require("../storage/postgres/postgres-us-company-store.js");
const {
  createPostgresUsCompanyRecordStore
} = require("../storage/postgres/us-company/postgres-us-company-record-store.js");
const {
  createPostgresUsCompanyVersionStore
} = require("../storage/postgres/us-company/postgres-us-company-version-store.js");

test("US company store normalizes company names for storage identity", () => {
  assert.equal(normalizeCompanyNameForIdentity("Omen AI Inc."), "omen ai");
  assert.equal(normalizeCompanyNameForIdentity("Omen AI"), "omen ai");
  assert.equal(normalizeCompanyNameForIdentity("Anthropic, PBC"), "anthropic pbc");
});

test("US company store dedupes records by normalized company name", () => {
  const records = dedupeCompaniesByName([
    { id: "us_older", title: "Omen AI Inc.", updatedAt: "2026-06-30T00:00:00.000Z", summary: "old" },
    { id: "us_newer", title: "Omen AI", updatedAt: "2026-07-01T00:00:00.000Z", summary: "new", website: "https://omen.ai" },
    { id: "us_other", title: "Aseon Labs", updatedAt: "2026-07-01T00:00:00.000Z" }
  ]);

  assert.deepEqual(records.map((item) => item.id), ["us_newer", "us_other"]);
});

test("US company record store owns record reads behind the facade", async () => {
  const recordStore = createPostgresUsCompanyRecordStore({
    query: async (_sql, params) => ({
      rows: [{
        id: params?.[0] || "us_acme",
        title: "Acme AI",
        status: "已发布",
        data: { title: "Acme AI" }
      }]
    })
  });

  const record = await recordStore.readUsCompanyById("us_acme");

  assert.equal(record.id, "us_acme");
  assert.equal(record.title, "Acme AI");
});

test("US company version store owns deterministic version writes behind the facade", async () => {
  const calls = [];
  const versionStore = createPostgresUsCompanyVersionStore({
    now: () => new Date("2026-07-29T08:00:00.000Z"),
    query: async (sql, params = []) => {
      calls.push({ sql: String(sql || ""), params });
      if (String(sql || "").includes("MAX(version_no)")) {
        return { rows: [{ max_version: 2 }] };
      }
      return { rows: [] };
    }
  });

  const result = await versionStore.recordUsCompanyVersion({
    company: { id: "us_acme", title: "Acme AI" },
    actor: "test"
  });

  assert.equal(result.versionNo, 3);
  assert.equal(result.createdAt, "2026-07-29T08:00:00.000Z");
  assert.match(result.id, /^us_acme:version_3_/);
  assert.ok(calls.some((call) => call.sql.includes("INSERT INTO wiki_us_company_versions")));
});

test("US company store reads compact directory projections", async () => {
  let capturedSql = "";
  const store = createPostgresUsCompanyStore({
    query: async (sql) => {
      capturedSql = String(sql || "");
      return { rows: [{
        id: "us_acme",
        title: "Acme AI",
        status: "已发布",
        summary: "Acme summary",
        website: "https://acme.example",
        updated_at: "2026-07-15T00:00:00.000Z",
        created_at: "2026-07-14T00:00:00.000Z",
        directory_data: {
          type: "US公司",
          fundingRound: "A轮",
          directoryProjection: true,
          directoryCategoryText: "AI 与智能化",
          directoryInvestmentFieldText: "AI 与智能化 / AI Infra"
        }
      }] };
    }
  });

  const records = await store.readUsCompanyDirectoryRecords();

  assert.equal(records[0].id, "us_acme");
  assert.equal(records[0].fundingRound, "A轮");
  assert.equal(records[0].directoryProjection, true);
  assert.equal(records[0].directoryInvestmentFieldText, "AI 与智能化 / AI Infra");
  assert.match(capturedSql, /wiki_us_company_directory_projections/);
  assert.match(capturedSql, /list_data AS directory_data/);
  assert.doesNotMatch(capturedSql, /FROM wiki_us_companies/);
});

test("US company store paginates and filters the materialized directory projection", async () => {
  const calls = [];
  const store = createPostgresUsCompanyStore({
    query: async (sql, params = []) => {
      const text = String(sql || "");
      calls.push({ text, params });
      if (text.includes("filtered_total")) {
        return { rows: [{ filtered_total: 17, total: 539, published: 539, linked: 0 }] };
      }
      if (text.includes("array_agg")) {
        return { rows: [{ category_text: "AI 与智能化", count: 174, companies: ["Acme AI"] }] };
      }
      return { rows: [{
        id: "us_acme",
        title: "Acme AI",
        status: "已发布",
        summary: "Acme summary",
        website: "https://acme.example",
        directory_data: {
          directoryProjection: true,
          directoryCategoryText: "AI 与智能化"
        }
      }] };
    }
  });

  const result = await store.readUsCompanyDirectoryPage({
    page: 2,
    pageSize: 15,
    q: "Acme AI",
    category: "AI 与智能化"
  });

  assert.equal(result.total, 17);
  assert.equal(result.metrics.total, 539);
  assert.equal(result.pagination.page, 2);
  assert.equal(result.records[0].id, "us_acme");
  assert.deepEqual(result.categoryFacets[0], {
    categoryText: "AI 与智能化",
    count: 174,
    companies: ["Acme AI"]
  });
  const pageCall = calls.find((call) => call.text.includes("LIMIT"));
  assert.match(pageCall.text, /wiki_us_company_directory_projections/);
  assert.match(pageCall.text, /category_level1 = \$1/);
  assert.match(pageCall.text, /search_text ILIKE ALL\(\$2::text\[\]\)/);
  assert.deepEqual(pageCall.params.slice(-2), [15, 15]);
  assert.equal(calls.some((call) => call.text.includes("FROM wiki_us_companies")), false);
});

test("US company store resolves one reference code in Postgres", async () => {
  let capturedParams = null;
  const store = createPostgresUsCompanyStore({
    query: async (_sql, params) => {
      capturedParams = params;
      return { rows: [{ reference_code: "US017" }] };
    }
  });

  assert.equal(await store.readUsCompanyReferenceCode("us_acme"), "US017");
  assert.deepEqual(capturedParams, ["us_acme"]);
  assert.equal(await store.readUsCompanyReferenceCode(""), "");
});

test("US company store returns a lightweight similarity corpus version", async () => {
  let capturedSql = "";
  const store = createPostgresUsCompanyStore({
    query: async (sql) => {
      capturedSql = String(sql || "");
      return { rows: [{ corpus_version: "68:company-time:124:source-time:version-time" }] };
    }
  });

  assert.equal(
    await store.readUsCompanySimilarityCorpusVersion(),
    "68:company-time:124:source-time:version-time"
  );
  assert.match(capturedSql, /wiki_us_companies/);
  assert.match(capturedSql, /wiki_us_company_sources/);
  assert.match(capturedSql, /wiki_us_company_versions/);
  assert.doesNotMatch(capturedSql, /SELECT\s+data/i);
});

test("US company store reads similarity sources for multiple companies in one query", async () => {
  let capturedParams = null;
  const store = createPostgresUsCompanyStore({
    query: async (_sql, params) => {
      capturedParams = params;
      return {
        rows: [{
          id: "source_1",
          company_id: "us_1",
          title: "Product",
          url: "https://example.com/product",
          source_type: "official",
          data: {},
          created_at: "2026-07-18T00:00:00.000Z"
        }]
      };
    }
  });

  const sources = await store.readUsCompanySourcesByCompanyIds(["us_1", "us_2", "us_1"]);

  assert.deepEqual(capturedParams, [["us_1", "us_2"]]);
  assert.equal(sources[0].companyId, "us_1");
  assert.equal(await store.readUsCompanySourcesByCompanyIds([]).then((items) => items.length), 0);
});

test("US company store upsert reuses existing same-name company id", async () => {
  const calls = [];
  const store = createPostgresUsCompanyStore({
    dateOrNull: (value) => value || null,
    stableHash: () => "hash",
    withClient: async (fn) => fn({ query: async () => ({ rows: [] }) }),
    query: async (sql, params = []) => {
      const text = String(sql || "");
      calls.push({ text, params });
      if (text.includes("SELECT id, title, data")) {
        return {
          rows: [{
            id: "us_omen_existing",
            title: "Omen AI Inc.",
            data: { title: "Omen AI Inc." }
          }]
        };
      }
      return { rows: [] };
    }
  });

  const result = await store.upsertUsCompanyRecord({
    id: "candidate_omen_new",
    title: "Omen AI",
    summary: "Omen AI 是一家美国公司。"
  });

  assert.equal(result.companyId, "us_omen_existing");
  const insertCall = calls.find((call) => call.text.includes("INSERT INTO wiki_us_companies"));
  assert.equal(insertCall.params[0], "us_omen_existing");
});

test("US company store publishes company, funding, sources and version in one transaction", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      const text = String(sql || "");
      calls.push({ text, params });
      if (text.includes("SELECT id, title, data")) {
        return { rows: [{ id: "us_existing", title: "Atomic AI", data: { title: "Atomic AI" } }] };
      }
      return { rows: [] };
    }
  };
  const store = createPostgresUsCompanyStore({
    dateOrNull: (value) => value || null,
    stableHash: () => "hash",
    withClient: async (callback) => callback(client),
    query: client.query
  });

  const result = await store.commitUsCompanyPublish({
    company: { id: "candidate_1", title: "Atomic AI", summary: "Atomic profile" },
    sources: [{ id: "candidate_1:source_1", title: "Source", url: "https://example.com/source" }],
    versions: [{ id: "candidate_1:version_1", versionNo: 1, snapshot: { id: "candidate_1", title: "Atomic AI" } }],
    fundingBundle: {
      claims: [{ id: "claim_1", fieldKey: "round", metadata: { fundingEventKey: "event_1" } }],
      canonicalEvents: [{ id: "event_1", round: "A轮", investors: [] }],
      projection: { schemaVersion: 3, sourceRevision: "funding:3" }
    },
    meta: { updatedAt: "2026-07-14T00:00:00.000Z" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.companyId, "us_existing");
  assert.equal(calls[0].text, "BEGIN");
  assert.equal(calls.at(-1).text, "COMMIT");
  assert.equal(calls.filter((call) => call.text === "BEGIN").length, 1);
  assert.equal(calls.filter((call) => call.text === "COMMIT").length, 1);
  assert.equal(calls.find((call) => call.text.includes("INSERT INTO wiki_us_companies")).params[0], "us_existing");
  assert.equal(calls.find((call) => call.text.includes("INSERT INTO wiki_us_company_sources")).params[0], "us_existing:source_1");
  const versionCall = calls.find((call) => call.text.includes("INSERT INTO wiki_us_company_versions"));
  assert.equal(versionCall.params[0], "us_existing:version_1");
  assert.equal(JSON.parse(versionCall.params[3]).id, "us_existing");
  assert.ok(calls.some((call) => call.text.includes("wiki_us_company_funding_claims")));
  assert.ok(calls.some((call) => call.text.includes("wiki_us_company_funding_events")));
  assert.ok(calls.some((call) => call.text.includes("wiki_us_company_projections")));
});

test("US company atomic publish rolls back every write when support persistence fails", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      const text = String(sql || "");
      calls.push({ text, params });
      if (text.includes("SELECT id, title, data")) return { rows: [] };
      if (text.includes("INSERT INTO wiki_us_company_sources")) throw new Error("source write failed");
      return { rows: [] };
    }
  };
  const store = createPostgresUsCompanyStore({
    dateOrNull: (value) => value || null,
    stableHash: () => "hash",
    withClient: async (callback) => callback(client),
    query: client.query
  });

  await assert.rejects(() => store.commitUsCompanyPublish({
    company: { id: "candidate_rollback", title: "Rollback AI" },
    sources: [{ title: "Broken source", url: "https://example.com/broken" }],
    versions: [{ versionNo: 1, snapshot: { id: "candidate_rollback" } }],
    fundingBundle: { claims: [], canonicalEvents: [], projection: null }
  }), /source write failed/);

  assert.ok(calls.some((call) => call.text.includes("INSERT INTO wiki_us_companies")));
  assert.equal(calls.at(-1).text, "ROLLBACK");
  assert.equal(calls.some((call) => call.text === "COMMIT"), false);
});

test("US company funding participant repair updates record, canonical funding and rollback version atomically", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      const text = String(sql || "");
      calls.push({ text, params });
      if (text.includes("MAX(version_no)")) return { rows: [{ max_version: 4 }] };
      return { rows: [] };
    }
  };
  const store = createPostgresUsCompanyStore({
    dateOrNull: (value) => value || null,
    stableHash: () => "hash",
    withClient: async (callback) => callback(client),
    query: client.query
  });

  const result = await store.commitUsCompanyFundingParticipantRepair({
    company: { id: "us_fish", title: "Fish Audio", fundingParticipantReview: { status: "reviewed" } },
    fundingBundle: {
      claims: [{ id: "claim_fish", fieldKey: "equityInvestors", metadata: { fundingEventKey: "event_fish" } }],
      canonicalEvents: [{ id: "event_fish", round: "种子轮", investors: [] }],
      projection: { schemaVersion: 3, sourceRevision: "funding:3:fish" }
    },
    version: {
      snapshot: { id: "us_fish", fundingParticipantReview: { status: "unresolved" } },
      reason: "before funding review",
      actor: "test"
    },
    meta: { updatedAt: "2026-08-02T00:00:00.000Z" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.versionNo, 5);
  assert.equal(calls[0].text, "BEGIN");
  assert.equal(calls.at(-1).text, "COMMIT");
  assert.ok(calls.some((call) => call.text.includes("INSERT INTO wiki_us_companies")));
  assert.ok(calls.some((call) => call.text.includes("wiki_us_company_funding_claims")));
  assert.ok(calls.some((call) => call.text.includes("wiki_us_company_funding_events")));
  assert.ok(calls.some((call) => call.text.includes("wiki_us_company_projections")));
  const versionCall = calls.find((call) => call.text.includes("INSERT INTO wiki_us_company_versions"));
  assert.equal(versionCall.params[2], 5);
  assert.equal(JSON.parse(versionCall.params[3]).fundingParticipantReview.status, "unresolved");
});

test("US company funding correction atomically replaces facts and records rollback version", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      const text = String(sql || "");
      calls.push({ text, params });
      if (text.includes("MAX(version_no)")) return { rows: [{ max_version: 5 }] };
      return { rows: [] };
    }
  };
  const store = createPostgresUsCompanyStore({
    dateOrNull: (value) => value || null,
    stableHash: () => "hash",
    withClient: async (callback) => callback(client),
    query: client.query
  });

  const result = await store.commitUsCompanyFundingCorrection({
    company: { id: "magic_school", title: "MagicSchool AI", cumulativeFundingAmount: "$65M" },
    fundingBundle: {
      claims: [{ id: "claim_a", fieldKey: "amount", metadata: { fundingEventKey: "event_a" } }],
      canonicalEvents: [{ id: "event_a", round: "A轮", amount: "$15M", investors: [] }],
      projection: { schemaVersion: 3, sourceRevision: "funding:3:magic" }
    },
    version: {
      snapshot: { id: "magic_school", fundingEvents: [{ amount: "$63M" }] },
      reason: "修正累计融资误识别",
      actor: "test"
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.versionNo, 6);
  assert.equal(calls[0].text, "BEGIN");
  assert.equal(calls.at(-1).text, "COMMIT");
  assert.ok(calls.some((call) => call.text.includes("INSERT INTO wiki_us_companies")));
  assert.ok(calls.some((call) => call.text.includes("wiki_us_company_funding_events")));
  assert.equal(JSON.parse(calls.find((call) => call.text.includes("INSERT INTO wiki_us_company_versions")).params[3]).fundingEvents[0].amount, "$63M");
});

test("US company profile v2 backfill rejects stale records and versions the previous profile atomically", async () => {
  const calls = [];
  const updatedAt = "2026-08-02T00:00:00.000Z";
  const client = {
    query: async (sql, params = []) => {
      const text = String(sql || "");
      calls.push({ text, params });
      if (text.includes("SELECT title, status")) {
        return { rows: [{
          title: "Fish Audio",
          status: "published",
          summary: "before",
          website: "https://fish.audio",
          updated_at: updatedAt,
          created_at: "2025-01-01T00:00:00.000Z",
          data: { id: "us_fish", type: "US公司", companyProfile: { schemaVersion: 1 } }
        }] };
      }
      if (text.includes("MAX(version_no)")) return { rows: [{ max_version: 2 }] };
      return { rows: [] };
    }
  };
  const store = createPostgresUsCompanyStore({
    dateOrNull: (value) => value || null,
    stableHash: () => "hash",
    withClient: async (callback) => callback(client),
    query: client.query
  });

  const result = await store.commitUsCompanyProfileV2Backfill({
    before: { id: "us_fish", type: "US公司", title: "Fish Audio", updatedAt },
    nextCompany: { id: "us_fish", type: "US公司", title: "Fish Audio", updatedAt, companyProfile: { schemaVersion: 2 } }
  });

  assert.equal(result.ok, true);
  assert.equal(result.versionNo, 3);
  assert.equal(calls[0].text, "BEGIN");
  assert.equal(calls.at(-1).text, "COMMIT");
  assert.ok(calls.some((call) => call.text.includes("INSERT INTO wiki_us_companies")));
  const versionCall = calls.find((call) => call.text.includes("INSERT INTO wiki_us_company_versions"));
  assert.equal(JSON.parse(versionCall.params[3]).companyProfile.schemaVersion, 1);
});

test("US company source supplement appends sources and version in one transaction", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      const text = String(sql || "");
      calls.push({ text, params });
      if (text.includes("MAX(version_no)")) return { rows: [{ max_version: 3 }] };
      return { rows: [] };
    }
  };
  const store = createPostgresUsCompanyStore({
    dateOrNull: (value) => value || null,
    stableHash: () => "hash",
    withClient: async (callback) => callback(client),
    query: client.query
  });

  const result = await store.commitUsCompanySourceSupplement({
    company: { id: "us_1", title: "Acme AI", summary: "updated" },
    sources: [{ id: "us_1:manual_1", title: "About", url: "https://acme.test/about", sourceType: "official_site" }],
    version: { snapshot: { id: "us_1", summary: "before" }, reason: "补充来源", actor: "editor" },
    meta: { updatedAt: "2026-07-17T00:00:00.000Z" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.versionNo, 4);
  assert.equal(calls[0].text, "BEGIN");
  assert.equal(calls.at(-1).text, "COMMIT");
  assert.equal(calls.some((call) => call.text.includes("DELETE FROM wiki_us_company_sources")), false);
  assert.equal(calls.find((call) => call.text.includes("INSERT INTO wiki_us_company_sources")).params[1], "us_1");
  assert.equal(calls.find((call) => call.text.includes("INSERT INTO wiki_us_company_versions")).params[2], 4);
});

test("US text search reads bounded projections and escapes wildcard tokens", async () => {
  const calls = [];
  const store = createPostgresUsCompanyRecordStore({ query: async (sql, params) => {
    calls.push({ sql, params }); return { rows: [{ data: { id: "us1", title: "Alpha AI" } }] };
  } });
  assert.deepEqual(await store.searchUsCompanyRecords("x"), []);
  assert.deepEqual(await store.searchUsCompanyRecords("Alpha 50%_AI", { limit: 5 }), [{ id: "us1", title: "Alpha AI" }]);
  assert.match(calls[0].sql, /FROM wiki_search_documents/);
  assert.doesNotMatch(calls[0].sql, /FROM wiki_us_companies/);
  assert.deepEqual(calls[0].params, [["%Alpha%", "%50\\%\\_AI%"], 15]);
});
