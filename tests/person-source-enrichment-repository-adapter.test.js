"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPersonSourceEnrichmentRepositoryAdapter
} = require("../person/services/person-source-enrichment-repository-adapter.js");
const { syncPersonLinksToCompanies } = require("../person/services/company-people-link-service.js");

test("person enrichment repository adapter commits the person and changed company projection", async () => {
  let committed = null;
  const adapter = createPersonSourceEnrichmentRepositoryAdapter({
    repository: {
      readPersonEnrichmentState: async () => ({ entries: [
        { id: "person_1", type: "人物", title: "张三", entryRevision: 3, personProfile: {} },
        { id: "company_1", type: "公司", title: "蓝海智能" },
        { id: "company_2", type: "公司", title: "不相关公司" }
      ] }),
      readPersonEnrichmentCompanies: async (_personId, companyIds) => companyIds.map(id => ({
        id,
        type: "公司",
        title: "蓝海智能",
        entryRevision: 7,
        peopleLinks: []
      })),
      commitPersonEnrichmentEntries: async entries => {
        committed = entries;
        return { ok: true };
      },
      readEntryById: async () => null
    },
    syncPersonLinks: syncPersonLinksToCompanies,
    now: () => "2026-09-30T00:00:00.000Z"
  });
  const mutation = await adapter.readPersonMutation("person_1");
  mutation.entry.personProfile.companyRelations = [{
    companyEntryId: "company_1",
    companyName: "蓝海智能",
    role: "CEO"
  }];
  await adapter.writePersonMutation(mutation);

  assert.deepEqual(committed.map(entry => entry.id), ["person_1", "company_1"]);
  assert.equal(committed[0].entryRevision, 3);
  assert.equal(committed[1].entryRevision, 7);
  assert.deepEqual(committed[1].peopleLinks.map(link => [link.personEntryId, link.role]), [["person_1", "CEO"]]);
});

test("person enrichment repository adapter surfaces conditional commit conflicts", async () => {
  const adapter = createPersonSourceEnrichmentRepositoryAdapter({
    repository: {
      readPersonEnrichmentState: async () => ({ entries: [{ id: "person_1", type: "人物", entryRevision: 1 }] }),
      readPersonEnrichmentCompanies: async () => [],
      commitPersonEnrichmentEntries: async () => ({
        ok: false,
        code: "PERSON_ENRICHMENT_INPUT_CONFLICT",
        retryable: true,
        error: "changed"
      }),
      readEntryById: async () => null
    }
  });
  const mutation = await adapter.readPersonMutation("person_1");
  await assert.rejects(
    () => adapter.writePersonMutation(mutation),
    error => error.code === "PERSON_ENRICHMENT_INPUT_CONFLICT" && error.retryable === true
  );
});
