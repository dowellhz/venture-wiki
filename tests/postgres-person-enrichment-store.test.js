"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresPersonEnrichmentStore
} = require("../storage/postgres/person/postgres-person-enrichment-store.js");

test("person enrichment store reads only the target person and lightweight company identities", async () => {
  const store = createPostgresPersonEnrichmentStore({
    readEntryById: async id => ({ id, type: "人物", entryRevision: 3 }),
    query: async () => ({ rows: [
      { id: "company_1", title: "Company", company_aliases: ["Alias"], aliases: [] },
      { id: "", title: "", company_aliases: [], aliases: [] }
    ] })
  });
  const state = await store.readPersonEnrichmentState("person_1");
  assert.deepEqual(state.entries, [
    { id: "person_1", type: "人物", entryRevision: 3 },
    { id: "company_1", title: "Company", type: "公司", companyAliases: ["Alias"], aliases: [] }
  ]);
});

test("person enrichment store hydrates only target and previously linked companies", async () => {
  let params = null;
  const store = createPostgresPersonEnrichmentStore({
    query: async (_sql, values) => {
      params = values;
      return { rows: [{ data: { id: "company_1", type: "公司", peopleLinks: [] }, revision: "7" }] };
    }
  });
  const companies = await store.readPersonEnrichmentCompanies("person_1", ["company_1", "company_1"]);
  assert.deepEqual(params, [["company_1"], "person_1"]);
  assert.deepEqual(companies, [{ id: "company_1", type: "公司", peopleLinks: [], entryRevision: 7 }]);
});

test("person enrichment commit locks every changed row and writes them atomically", async () => {
  const statements = [];
  const writes = [];
  const client = { query: async (sql, params = []) => {
    const text = String(sql).trim();
    statements.push({ text, params });
    if (text.includes("SELECT id, revision")) return { rows: [
      { id: "company_1", revision: 7 },
      { id: "person_1", revision: 3 }
    ] };
    return { rows: [] };
  } };
  const store = createPostgresPersonEnrichmentStore({
    withClient: async run => run(client),
    prepareEntryForStorage: async entry => ({ entry: { ...entry, prepared: true } }),
    upsertEntryWithClient: async (_tx, entry) => writes.push(entry),
    upsertIndustryReportWithClient: async () => {}
  });
  const result = await store.commitPersonEnrichmentEntries([
    { id: "person_1", type: "人物", entryRevision: 3 },
    { id: "company_1", type: "公司", entryRevision: 7 }
  ]);
  assert.equal(result.ok, true);
  assert.deepEqual(result.revisions, { person_1: 4, company_1: 8 });
  assert.deepEqual(statements.find(item => item.text.includes("SELECT id, revision")).params, [["company_1", "person_1"]]);
  assert.equal(statements.at(-1).text, "COMMIT");
  assert.deepEqual(writes.map(entry => [entry.id, entry.prepared]), [["person_1", true], ["company_1", true]]);
});

test("person enrichment commit rejects a changed or deleted related company", async () => {
  let writes = 0;
  const client = { query: async sql => {
    if (String(sql).includes("SELECT id, revision")) return { rows: [{ id: "person_1", revision: 3 }] };
    return { rows: [] };
  } };
  const store = createPostgresPersonEnrichmentStore({
    withClient: async run => run(client),
    upsertEntryWithClient: async () => { writes += 1; }
  });
  const result = await store.commitPersonEnrichmentEntries([
    { id: "person_1", type: "人物", entryRevision: 3 },
    { id: "company_1", type: "公司", entryRevision: 7 }
  ]);
  assert.equal(result.code, "PERSON_ENRICHMENT_INPUT_CONFLICT");
  assert.equal(result.entryId, "company_1");
  assert.equal(result.actualRevision, null);
  assert.equal(writes, 0);
});
