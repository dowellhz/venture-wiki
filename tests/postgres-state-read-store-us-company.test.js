const assert = require("node:assert/strict");
const test = require("node:test");
const { createPostgresStateReadStore } = require("../storage/postgres/postgres-state-read-store.js");

test("postgres state reader exposes dedicated US company refs separately from client entries", async () => {
  const queries = [];
  const store = createPostgresStateReadStore({
    getPool: async () => ({
      query: async (sql) => {
        const text = String(sql || "");
        queries.push(text);
        if (text.includes("FROM wiki_entries")) {
          return {
            rows: [
              { entry_type: "公司", total: 1 }
            ]
          };
        }
        if (text.includes("FROM wiki_drafts")) return { rows: [] };
        if (text.includes("FROM wiki_app_state")) return { rows: [{ key: "schemaVersion", value: "1" }] };
        if (text.includes("FROM wiki_sources_core")) return { rows: [{ total: 0 }] };
        if (text.includes("FROM wiki_pipeline_items")) return { rows: [{ total: 0 }] };
        if (text.includes("FROM wiki_us_companies")) {
          return {
            rows: [{
              entry_id: "us_company_1",
              title: "US Co",
              status: "已发布"
            }]
          };
        }
        return { rows: [] };
      }
    }),
    ensureSchema: async () => {},
    readFinancingRadarState: async () => ({ candidates: [], runs: [] })
  });

  const state = await store.readClientStateCore();

  assert.deepEqual(state.entries, []);
  assert.deepEqual(state.usCompanyEntries.map((entry) => entry.entryId), ["us_company_1"]);
  assert.equal(state.usCompanyEntries[0].data, undefined);
  assert.equal(state.counts.entries, 1);
  assert.deepEqual(state.counts.byType, { 公司: 1 });
  assert.equal(queries.some((sql) => /SELECT[^]*entry\.data[^]*FROM wiki_entries/i.test(sql)), false);
  assert.equal(queries.find((sql) => sql.includes("FROM wiki_us_companies")).includes(", data"), false);
  const draftQuery = queries.find((sql) => sql.includes("FROM wiki_drafts"));
  assert.match(draftQuery, /data #> '\{\}' AS data\s+FROM wiki_drafts\s+WHERE [(]data->>'lifecycleStatus'[)] IS DISTINCT FROM '已归档'\s+OFFSET 0/);
  // Sorting unpacked bodies spills large drafts to temporary files. Only sort the projected rows.
  assert.match(draftQuery, /OFFSET 0[^]*ORDER BY created_at NULLS LAST, id/);
  assert.equal(draftQuery.match(/ORDER BY/g).length, 1);
  assert.match(draftQuery, /data #> '\{quality,status\}'/);
  assert.match(draftQuery, /'qualityProfile', data->'qualityProfile'/);
  assert.match(draftQuery, /'lifecycleStatus', data->'lifecycleStatus'/);
  assert.match(draftQuery, /'archivedAt', data->'archivedAt'/);
  assert.match(draftQuery, /'archiveReason', data->'archiveReason'/);
});

test("postgres state reader does not repair source links or person derived fields on read", async () => {
  const stalePerson = {
    id: "person_stale",
    title: "测试人物",
    type: "人物",
    sourceIds: ["src_entry"],
    sections: { 关联公司: "旧公司" },
    personProfile: { currentCompanies: ["旧公司"], companyRelations: [] },
    personFacts: [{
      id: "fact_current",
      factType: "current_role",
      status: "accepted",
      normalizedValue: { organization: "新公司", role: "CEO", isCurrent: true }
    }]
  };
  const legacyCompany = {
    id: "company_legacy_alias",
    title: "旧别名公司",
    type: "公司",
    companyAliases: "旧别名",
    aliases: ["Legacy Alias"]
  };
  const store = createPostgresStateReadStore({
    getPool: async () => ({
      query: async (sql) => {
        const text = String(sql || "");
        if (text.includes("FROM wiki_entries")) return { rows: [{ data: stalePerson }, { data: legacyCompany }] };
        if (text.includes("FROM wiki_sources_core") && text.includes("COUNT")) return { rows: [{ total: 1 }] };
        if (text.includes("FROM wiki_sources_core")) return { rows: [{ data: { id: "src_reverse", usedBy: ["person_stale"] } }] };
        if (text.includes("FROM wiki_drafts")) return { rows: [] };
        if (text.includes("FROM wiki_pipeline_items") && text.includes("COUNT")) return { rows: [{ total: 0 }] };
        if (text.includes("FROM wiki_pipeline_items")) return { rows: [] };
        if (text.includes("FROM wiki_app_state")) return { rows: [{ key: "schemaVersion", value: "1" }] };
        if (text.includes("FROM wiki_us_companies")) return { rows: [] };
        return { rows: [] };
      }
    }),
    ensureSchema: async () => {},
    readFinancingRadarState: async () => ({ candidates: [], runs: [] })
  });

  const fullState = await store.readState();
  const clientState = await store.readClientState();
  const coreState = await store.readClientStateCore();

  const fullPerson = fullState.entries.find((entry) => entry.id === "person_stale");
  const clientPerson = clientState.entries.find((entry) => entry.id === "person_stale");
  const clientCompany = clientState.entries.find((entry) => entry.id === "company_legacy_alias");
  assert.deepEqual(fullPerson.sourceIds, ["src_entry"]);
  assert.equal(fullPerson.sections.关联公司, "旧公司");
  assert.deepEqual(clientPerson.sourceIds, ["src_entry"]);
  assert.equal(clientPerson.sections.关联公司, "旧公司");
  assert.deepEqual(clientCompany.companyAliases, []);
  assert.deepEqual(coreState.entries, []);
});

test("postgres client state hides superseded drafts while full state retains them", async () => {
  const draftQueries = [];
  const store = createPostgresStateReadStore({
    getPool: async () => ({
      query: async (sql) => {
        const text = String(sql || "");
        if (text.includes("FROM wiki_drafts")) {
          draftQueries.push(text);
          return { rows: [] };
        }
        if (text.includes("COUNT")) return { rows: [{ total: 0 }] };
        return { rows: [] };
      }
    }),
    ensureSchema: async () => {},
    readFinancingRadarState: async () => ({ candidates: [], runs: [] })
  });

  await store.readState();
  await store.readClientState();
  await store.readClientStateCore();

  assert.doesNotMatch(draftQueries[0], /supersession/u);
  assert.match(draftQueries[1], /researchPlan,supersession,status/u);
  assert.match(draftQueries[2], /researchPlan,supersession,status/u);
  assert.match(draftQueries[2], /WHERE [(]data->>'lifecycleStatus'[)] IS DISTINCT FROM '已归档'/u);
  assert.doesNotMatch(draftQueries[0], /IS DISTINCT FROM '已归档'/u);
  assert.doesNotMatch(draftQueries[1], /IS DISTINCT FROM '已归档'/u);
});

test("postgres full-state compatibility export reads auth from its dedicated owner", async () => {
  const store = createPostgresStateReadStore({
    getPool: async () => ({
      query: async (sql) => {
        const text = String(sql || "");
        if (text.includes("FROM wiki_app_state")) {
          return { rows: [
            { key: "users", value: [{ username: "stale-user" }] },
            { key: "authSessions", value: [{ tokenHash: "stale-session" }] }
          ] };
        }
        return { rows: [] };
      }
    }),
    ensureSchema: async () => {},
    buildFinancingRadarAppState: () => ({}),
    readAuthState: async () => ({
      users: [{ username: "current-user" }],
      authSessions: [{ tokenHash: "current-session" }],
      revision: 3
    })
  });

  const state = await store.readState();

  assert.equal(state.users[0].username, "current-user");
  assert.equal(state.authSessions[0].tokenHash, "current-session");
});

test("postgres compatibility views read CN radar state from its dedicated owner", async () => {
  const staleRadar = { enabled: false, source: "legacy-app-state" };
  const currentRadar = { enabled: true, source: "dedicated-owner", candidates: [{ id: "candidate_1" }] };
  const currentTaxonomy = [{ level1: "AI 与智能化", level2: ["智能体"] }];
  const store = createPostgresStateReadStore({
    getPool: async () => ({
      query: async (sql) => {
        const text = String(sql || "");
        if (text.includes("FROM wiki_app_state")) {
          return { rows: [
            { key: "financingRadar", value: staleRadar },
            { key: "companyTaxonomy", value: [{ level1: "旧分类", level2: [] }] }
          ] };
        }
        return { rows: [] };
      }
    }),
    ensureSchema: async () => {},
    readFinancingRadarState: async () => currentRadar,
    readFinancingRadarMeta: async () => ({ enabled: true, source: "dedicated-owner" }),
    readCompanyDirectoryTaxonomy: async () => currentTaxonomy
  });

  const full = await store.readState();
  const client = await store.readClientState();
  const core = await store.readClientStateCore();

  assert.deepEqual(full.financingRadar, currentRadar);
  assert.deepEqual(client.financingRadar, { enabled: true, source: "dedicated-owner" });
  assert.deepEqual(core.financingRadar, { enabled: true, source: "dedicated-owner" });
  assert.deepEqual(full.companyTaxonomy, currentTaxonomy);
  assert.deepEqual(client.companyTaxonomy, currentTaxonomy);
  assert.deepEqual(core.companyTaxonomy, currentTaxonomy);
});

test("postgres compatibility views read Lint state from its dedicated owner", async () => {
  const lintState = {
    lintConfig: { mode: "trust-ai" },
    lintHealth: { score: 96 },
    lintFindings: [{ id: "finding_1" }],
    lintExecutions: [{ id: "execution_1" }],
    lintRuns: [{ id: "run_1" }]
  };
  const store = createPostgresStateReadStore({
    getPool: async () => ({
      query: async (sql) => {
        if (String(sql).includes("FROM wiki_app_state")) {
          return { rows: [
            { key: "lintConfig", value: { mode: "stale" } },
            { key: "lintHealth", value: { score: 1 } }
          ] };
        }
        return { rows: [] };
      }
    }),
    ensureSchema: async () => {},
    readFinancingRadarState: async () => ({ candidates: [], runs: [] }),
    readLintState: async () => lintState,
    readLintCompactState: async () => lintState
  });

  const full = await store.readState();
  const client = await store.readClientState();

  assert.deepEqual(full.lintConfig, lintState.lintConfig);
  assert.deepEqual(full.lintHealth, lintState.lintHealth);
  assert.deepEqual(full.lintFindings, lintState.lintFindings);
  assert.deepEqual(client.lintConfig, lintState.lintConfig);
  assert.deepEqual(client.lintHealth, lintState.lintHealth);
});
