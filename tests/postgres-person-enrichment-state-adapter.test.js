"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresPersonEnrichmentStateAdapter
} = require("../storage/postgres/person/postgres-person-enrichment-state-adapter.js");

test("person enrichment adapter reads targeted state and commits through the Person command", async () => {
  const person = {
    id: "person_1",
    type: "人物",
    title: "张三",
    entryRevision: 4,
    personProfile: {
      companyRelations: [{ companyEntryId: "company_1", companyName: "示例科技", role: "CEO" }]
    }
  };
  const company = {
    id: "company_1",
    type: "公司",
    title: "示例科技",
    entryRevision: 2,
    peopleLinks: []
  };
  const commits = [];
  const adapter = createPostgresPersonEnrichmentStateAdapter({
    postgresWikiStore: {
      readEntryById: async () => structuredClone(person),
      readEntriesByType: async () => [structuredClone(company)],
      commitPersonEnrichmentMutation: async (payload) => {
        commits.push(structuredClone(payload));
        return { ok: true, revision: 5, versionId: "version_5" };
      }
    },
    readClientState: async () => ({ entries: [{ id: "person_1" }] }),
    now: () => "2026-10-05T12:00:00.000Z"
  });

  const mutation = await adapter.readPersonMutation("person_1");
  mutation.entry.personFacts = [{ id: "fact_1", status: "accepted" }];
  const result = await adapter.writePersonMutation(mutation, {
    actor: "测试",
    reason: "接受人物事实",
    source: "person_fact_review",
    auditType: "person.fact.accept_committed"
  });

  assert.equal(result.ok, true);
  assert.equal(mutation.entry.entryRevision, 5);
  assert.equal(commits[0].person.personFacts[0].id, "fact_1");
  assert.deepEqual(commits[0].changedCompanies.map((entry) => entry.id), ["company_1"]);
  assert.equal(commits[0].changedCompanies[0].peopleLinks[0].personEntryId, "person_1");
  assert.equal(commits[0].auditType, "person.fact.accept_committed");
  assert.deepEqual(await adapter.readResponseState(), { entries: [{ id: "person_1" }] });
});
