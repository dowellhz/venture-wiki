"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresPersonIdentityMergeStore
} = require("../storage/postgres/identity/postgres-person-identity-merge-store.js");

test("person identity merge commits version, entries, source reassignment, delete and audit atomically", async () => {
  const calls = [];
  const writes = [];
  const client = {
    query: async (sql, params = []) => {
      const normalized = String(sql).replace(/\s+/g, " ").trim();
      calls.push({ sql: normalized, params });
      if (normalized.startsWith("SELECT id, revision FROM wiki_entries")) {
        return { rows: [
          { id: "company_1", revision: 5 },
          { id: "person_duplicate", revision: 3 },
          { id: "person_survivor", revision: 7 }
        ] };
      }
      if (normalized.startsWith("SELECT data FROM wiki_sources_core")) {
        return { rows: [{ data: { id: "source_1", usedBy: ["person_duplicate"] } }] };
      }
      return { rows: [] };
    }
  };
  const audits = [];
  const sources = [];
  const store = createPostgresPersonIdentityMergeStore({
    withClient: async (run) => run(client),
    prepareEntryForStorage: async (entry) => ({ entry, industryReport: null }),
    upsertEntryWithClient: async (_tx, entry) => writes.push(entry),
    upsertSourceWithClient: async (_tx, source) => sources.push(source),
    recordEntryVersionWithClient: async () => ({ ok: true, id: "version_8", versionNo: 8 }),
    appendAuditEventWithClient: async (_tx, event) => audits.push(event),
    stableHash: () => "hash",
    dateOrNull: (value) => value || null
  });

  const result = await store.commitPersonIdentityMerge({
    survivor: person("person_survivor", 7, ["source_1"]),
    duplicate: person("person_duplicate", 3, ["source_1"]),
    changedCompanies: [{ id: "company_1", type: "公司", entryRevision: 5 }],
    actor: "reviewer",
    decision: { samePerson: true, confidence: 0.98, recommendedAction: "merge" },
    decidedAt: "2026-10-05T00:00:00.000Z"
  });

  assert.equal(result.ok, true);
  assert.equal(writes[0].currentVersionId, "version_8");
  assert.deepEqual(writes.map((entry) => entry.id), ["person_survivor", "company_1"]);
  assert.deepEqual(sources[0].usedBy, ["person_survivor"]);
  assert.equal(audits[0].type, "person.duplicate_merge.applied");
  assert.match(result.identityRedirect.redirectId, /^identity-redirect-/);
  assert.equal(calls.some((call) => call.sql.includes("INSERT INTO wiki_entity_identity_redirects")), true);
  assert.equal(calls.some((call) => call.sql.includes("redirect chain flattened during person merge")), true);
  assert.equal(calls.some((call) => call.sql.includes("SET status = 'merged'")), true);
  assert.equal(calls.some((call) => call.sql === "DELETE FROM wiki_entries WHERE id = $1"), true);
  assert.equal(calls.at(-1).sql, "COMMIT");
});

test("person identity merge rejects stale input before any write", async () => {
  const calls = [];
  let writes = 0;
  const client = {
    query: async (sql) => {
      const normalized = String(sql).replace(/\s+/g, " ").trim();
      calls.push(normalized);
      if (normalized.startsWith("SELECT id, revision FROM wiki_entries")) {
        return { rows: [
          { id: "person_duplicate", revision: 3 },
          { id: "person_survivor", revision: 8 }
        ] };
      }
      return { rows: [] };
    }
  };
  const store = createPostgresPersonIdentityMergeStore({
    withClient: async (run) => run(client),
    prepareEntryForStorage: async (entry) => ({ entry }),
    upsertEntryWithClient: async () => { writes += 1; },
    recordEntryVersionWithClient: async () => ({ ok: true }),
    appendAuditEventWithClient: async () => {}
  });

  const result = await store.commitPersonIdentityMerge({
    survivor: person("person_survivor", 7),
    duplicate: person("person_duplicate", 3)
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "ENTRY_REVISION_CONFLICT");
  assert.equal(result.staleWriteRejected, true);
  assert.equal(writes, 0);
  assert.equal(calls.at(-1), "ROLLBACK");
});

function person(id, entryRevision, sourceIds = []) {
  return { id, type: "人物", title: "同名人物", status: "已发布", entryRevision, sourceIds };
}
