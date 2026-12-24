"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresPersonCeoEnrichmentStateAdapter
} = require("../storage/postgres/person/postgres-person-ceo-enrichment-state-adapter.js");

test("person CEO adapter atomically commits the person and changed company links", async () => {
  const records = new Map([
    ["person_1", {
      id: "person_1",
      type: "人物",
      title: "张三",
      personProfile: {
        companyRelations: [{
          companyEntryId: "company_1",
          companyName: "示例科技",
          role: "CEO"
        }]
      }
    }],
    ["company_1", {
      id: "company_1",
      type: "公司",
      title: "示例科技",
      peopleLinks: []
    }],
    ["company_2", {
      id: "company_2",
      type: "公司",
      title: "其他公司",
      peopleLinks: []
    }]
  ]);
  const atomicCommits = [];
  const adapter = createPostgresPersonCeoEnrichmentStateAdapter({
    wikiRepositoryV2: {
      entries: {
        getById: async (id) => clone(records.get(id)),
        listByType: async () => [clone(records.get("company_1")), clone(records.get("company_2"))],
        commitPersonEnrichmentMutation: async (payload) => {
          atomicCommits.push(clone(payload));
          const revision = Number(payload.person.entryRevision || 0) + 1;
          records.set(payload.person.id, clone({ ...payload.person, entryRevision: revision }));
          for (const entry of payload.changedCompanies) records.set(entry.id, clone(entry));
          return { ok: true, revision };
        }
      }
    },
    now: () => "2026-07-19T00:00:00.000Z"
  });

  const start = await adapter.readStateForStart({ personId: "person_1", companyId: "company_1" });
  assert.deepEqual(start.entries.map((entry) => entry.id), ["person_1", "company_1"]);
  await adapter.writeStartedState(start, { personId: "person_1" });
  assert.equal(atomicCommits[0].source, "person_ceo_enrichment_start");

  const latest = await adapter.readLatestState({ personId: "person_1", companyId: "company_1" });
  const person = latest.entries.find((entry) => entry.id === "person_1");
  await adapter.writeCompletedState(latest, person);

  assert.equal(atomicCommits[1].person.id, "person_1");
  assert.deepEqual(atomicCommits[1].changedCompanies.map((entry) => entry.id), ["company_1"]);
  assert.equal(atomicCommits[1].changedCompanies[0].peopleLinks[0].personEntryId, "person_1");
  assert.equal(person.entryRevision, 2);
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
