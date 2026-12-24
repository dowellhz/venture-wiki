"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresPersonMaintenanceStore
} = require("../storage/postgres/person/postgres-person-maintenance-store.js");

test("person maintenance store reads only people, companies, taxonomy and eligible jobs", async () => {
  const calls = [];
  const store = createPostgresPersonMaintenanceStore({
    query: async sql => {
      calls.push(String(sql));
      if (String(sql).includes("FROM wiki_entries")) return { rows: [{ data: { id: "person_1", type: "人物" }, revision: "4" }] };
      if (String(sql).includes("wiki_app_state")) return { rows: [{ value: [{ id: "field_1" }] }] };
      return { rows: [{
        data: { id: "job_person_enrich_1", result: { facts: 1 } },
        job_type: "person-ceo-enrichment",
        status: "completed",
        payload: { source: "bulk-ceo-enrichment" },
        result: { facts: 2 },
        version: "7"
      }] };
    }
  });

  const state = await store.readPersonMaintenanceState({ includeJobs: true });

  assert.deepEqual(state.entries, [{ id: "person_1", type: "人物", entryRevision: 4 }]);
  assert.deepEqual(state.companyTaxonomy, [{ id: "field_1" }]);
  assert.deepEqual(state.jobs, [{
    id: "job_person_enrich_1",
    type: "person-ceo-enrichment",
    status: "completed",
    payload: { source: "bulk-ceo-enrichment" },
    result: { facts: 2 },
    version: 7
  }]);
  assert.equal(calls.length, 3);
  assert(calls.every(sql => !/SELECT\s+\*/i.test(sql)));
  assert(calls.some(sql => /job_type='person-ceo-enrichment'/.test(sql)));
});

test("person maintenance store atomically writes an existing person, a new person and a job", async () => {
  const statements = [];
  const entries = [];
  const client = { query: async (sql, params = []) => {
    const text = String(sql).trim();
    statements.push({ text, params });
    if (text.includes("FROM wiki_entries") && text.includes("FOR UPDATE")) {
      return { rows: [{ id: "person_existing", entry_type: "人物", revision: 3 }] };
    }
    if (text.includes("FROM wiki_jobs") && text.includes("FOR UPDATE")) {
      return { rows: [{ id: "job_person_enrich_1", job_type: "person-ceo-enrichment", status: "completed", payload: { source: "bulk-ceo-enrichment" }, result: { facts: 2 }, version: 6 }] };
    }
    if (text.startsWith("UPDATE wiki_jobs")) return { rows: [{ id: "job_person_enrich_1" }] };
    return { rows: [] };
  } };
  const store = createStore(client, entries);

  const result = await store.commitPersonMaintenanceBatch({
    entries: [
      { entry: { id: "person_existing", type: "人物", title: "Existing" }, expectedRevision: 3 },
      { entry: { id: "person_new", type: "人物", title: "New" }, expectedRevision: null }
    ],
    jobs: [{
      job: { id: "job_person_enrich_1", result: { facts: 2, lowCoverage: true }, updatedAt: "2026-09-30T00:00:00.000Z" },
      expectedVersion: 6,
      expectedFacts: 2
    }]
  });

  assert.deepEqual({ ok: result.ok, entries: result.entries, jobs: result.jobs }, { ok: true, entries: 2, jobs: 1 });
  assert.deepEqual(entries.map(entry => entry.id), ["person_existing", "person_new"]);
  assert.equal(statements.at(-1).text, "COMMIT");
  assert.equal(statements.filter(item => item.text.includes("pg_advisory_xact_lock")).length, 2);
  const update = statements.find(item => item.text.startsWith("UPDATE wiki_jobs"));
  assert.deepEqual(JSON.parse(update.params[2]), { facts: 2, lowCoverage: true });
  assert.match(update.text, /data=COALESCE\(data/);
  assert.match(update.text, /job_type='person-ceo-enrichment'/);
});

test("person maintenance store rejects entry and job conflicts before any write", async () => {
  for (const conflict of ["entry", "job", "job-type", "new-entry"]) {
    const writes = [];
    const client = { query: async sql => {
      const text = String(sql);
      if (text.includes("FROM wiki_entries") && text.includes("FOR UPDATE")) {
        if (conflict === "new-entry") return { rows: [{ id: "person_1", entry_type: "人物", revision: 0 }] };
        return { rows: [{ id: "person_1", entry_type: "人物", revision: conflict === "entry" ? 5 : 4 }] };
      }
      if (text.includes("FROM wiki_jobs") && text.includes("FOR UPDATE")) {
        return { rows: [{ id: "job_1", job_type: conflict === "job-type" ? "other" : "person-ceo-enrichment",
          status: "completed", payload: { source: "bulk-ceo-enrichment" }, result: { facts: 3 }, version: conflict === "job" ? 9 : 8 }] };
      }
      return { rows: [] };
    } };
    const store = createStore(client, writes);
    const result = await store.commitPersonMaintenanceBatch({
      entries: [{ entry: { id: "person_1", type: "人物" }, expectedRevision: conflict === "new-entry" ? null : 4 }],
      jobs: [{ job: { id: "job_1", result: { facts: 3 } }, expectedVersion: 8, expectedFacts: 3 }]
    });
    assert.equal(result.ok, false, conflict);
    assert.match(result.code, /^PERSON_MAINTENANCE_(ENTRY|JOB)_CONFLICT$/);
    assert.equal(writes.length, 0);
  }
});

function createStore(client, entryWrites) {
  return createPostgresPersonMaintenanceStore({
    withClient: async run => run(client),
    prepareEntryForStorage: async entry => ({ entry }),
    upsertEntryWithClient: async (_tx, entry) => entryWrites.push(entry),
    upsertIndustryReportWithClient: async () => {}
  });
}
