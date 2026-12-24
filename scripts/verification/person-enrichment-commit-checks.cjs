"use strict";

const assert = require("node:assert/strict");
const {
  createPostgresPersonEnrichmentStore
} = require("../../storage/postgres/person/postgres-person-enrichment-store.js");
const {
  createPersonSourceEnrichmentRepositoryAdapter
} = require("../../person/services/person-source-enrichment-repository-adapter.js");
const { syncPersonLinksToCompanies } = require("../../person/services/company-people-link-service.js");
const { upsertEntryWithClient } = require("../../storage/postgres/postgres-entry-write-store.js");
const { stableHash, dateOrNull } = require("../../storage/postgres/postgres-wiki-utils.js");

async function verifyPersonEnrichmentCommit({ pool, query }) {
  const withClient = async action => {
    const client = await pool.connect();
    try { return await action(client); }
    finally { client.release(); }
  };
  const options = { stableHash, dateOrNull };
  const readEntryById = async id => {
    const row = (await query("SELECT data,revision FROM wiki_entries WHERE id=$1", [id])).rows[0];
    return row?.data ? { ...row.data, entryRevision: Number(row.revision || 0) } : null;
  };
  const store = createPostgresPersonEnrichmentStore({
    query,
    withClient,
    readEntryById,
    prepareEntryForStorage: async entry => {
      const { entryRevision: _revision, ...persistable } = entry;
      return { entry: persistable, industryReport: null };
    },
    upsertEntryWithClient: (client, entry) => upsertEntryWithClient(client, entry, options),
    upsertIndustryReportWithClient: async () => {}
  });
  let injectCommitConflict = false;
  const repository = {
    ...store,
    readEntryById,
    commitPersonEnrichmentEntries: async entries => {
      if (injectCommitConflict) {
        injectCommitConflict = false;
        await query("UPDATE wiki_entries SET revision=revision+1,data=jsonb_set(data,'{lateNote}',to_jsonb('late concurrent'::text)) WHERE id=$1", [companyId]);
      }
      return store.commitPersonEnrichmentEntries(entries);
    }
  };
  const adapter = createPersonSourceEnrichmentRepositoryAdapter({
    repository,
    syncPersonLinks: syncPersonLinksToCompanies,
    now: () => "2026-09-30T00:00:00.000Z"
  });
  const personId = "person-enrichment-fixture";
  const companyId = "person-enrichment-company";
  await upsertEntryWithClient(pool, {
    id: companyId,
    type: "公司",
    title: "人物事务公司",
    status: "已发布",
    peopleLinks: []
  }, options);
  await upsertEntryWithClient(pool, {
    id: personId,
    type: "人物",
    title: "人物事务测试",
    status: "已发布",
    personProfile: { companyRelations: [] }
  }, options);

  const first = await adapter.readPersonMutation(personId);
  first.entry.summary = "first committed summary";
  first.entry.personProfile.companyRelations = [{ companyEntryId: companyId, companyName: "人物事务公司", role: "CEO" }];
  await adapter.writePersonMutation(first);
  const committedPerson = await readEntryById(personId);
  const committedCompany = await readEntryById(companyId);
  assert.equal(committedPerson.summary, "first committed summary");
  assert.deepEqual(committedCompany.peopleLinks.map(link => [link.personEntryId, link.role]), [[personId, "CEO"]]);

  const stale = await adapter.readPersonMutation(personId);
  stale.entry.summary = "merged with current company";
  stale.entry.personProfile.companyRelations = [{ companyEntryId: companyId, companyName: "人物事务公司", role: "CTO" }];
  await query("UPDATE wiki_entries SET revision=revision+1,data=jsonb_set(data,'{note}',to_jsonb('concurrent'::text)) WHERE id=$1", [companyId]);
  await adapter.writePersonMutation(stale);
  const mergedPerson = await readEntryById(personId);
  const mergedCompany = await readEntryById(companyId);
  assert.equal(mergedPerson.summary, "merged with current company");
  assert.equal(mergedCompany.note, "concurrent");
  assert.deepEqual(mergedCompany.peopleLinks.map(link => [link.personEntryId, link.role]), [[personId, "CTO"]]);

  const late = await adapter.readPersonMutation(personId);
  late.entry.summary = "must roll back";
  late.entry.personProfile.companyRelations = [{ companyEntryId: companyId, companyName: "人物事务公司", role: "CFO" }];
  injectCommitConflict = true;
  await assert.rejects(
    () => adapter.writePersonMutation(late),
    error => error.code === "PERSON_ENRICHMENT_INPUT_CONFLICT" && error.retryable === true
  );
  const rolledBackPerson = await readEntryById(personId);
  const concurrentCompany = await readEntryById(companyId);
  assert.equal(rolledBackPerson.summary, "merged with current company");
  assert.equal(concurrentCompany.note, "concurrent");
  assert.equal(concurrentCompany.lateNote, "late concurrent");
  assert.deepEqual(concurrentCompany.peopleLinks.map(link => [link.personEntryId, link.role]), [[personId, "CTO"]]);
}

module.exports = { verifyPersonEnrichmentCommit };
