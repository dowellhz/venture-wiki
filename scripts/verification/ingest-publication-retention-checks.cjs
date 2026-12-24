"use strict";
const assert = require("node:assert/strict");
const { publicationRequestIdentity } = require("../../ingest/ingest-publication-checkpoint.js");
const { createIngestMaterialsOrchestrationService } = require("../../ingest/ingest-materials-orchestration-service.js");
const { createWikiRepositoryV2 } = require("../../repositories/wiki-repository-v2.js");
const { createIngestStateRepository } = require("../../ingest/ingest-state-repository.js");
const { createIngestResultPersistenceService } = require("../../ingest/ingest-result-persistence-service.js");
const { createPostgresEntryCommitStore } = require("../../storage/postgres/postgres-entry-commit-store.js");
const { upsertEntryWithClient } = require("../../storage/postgres/postgres-entry-write-store.js");
const { upsertDraftWithClient } = require("../../storage/postgres/postgres-draft-record-access.js");
const { upsertSourceWithClient } = require("../../storage/postgres/postgres-source-record-access.js");
async function verifyIngestReceiptRetention({ query, withClient, options }) {
  const entry = { id: "retention-entry", type: "资料", title: "入库回执", companyIntro: "初始正文", sourceIds: ["retention-source"], status: "已发布" };
  const source = { id: "retention-source", title: "来源", parsedText: "初始来源正文" };
  const draft = { ...entry, id: "retention-draft", status: "待审核" };
  const approval = { ok: true, entryId: entry.id, publicationEffects: { version: 1, event: {}, effects: [] },
    lint: { async: true, pending: true, jobId: "retention-lint" } };
  const original = { state: { entries: [entry], sources: [source], drafts: [], pipeline: [] }, ingestResults: [{ source, draft, autoApproval: approval }] };
  let classifications = 0, lints = 0;
  const createService = () => {
    const store = { isEnabled: () => true, ...createPostgresEntryCommitStore({ withClient, ...options,
      prepareEntryForStorage: async value => ({ entry: value }),
      upsertEntryWithClient: (client, value) => upsertEntryWithClient(client, value, options),
      upsertDraftWithClient: (client, value) => upsertDraftWithClient(client, value, options), upsertSourceWithClient }) };
    const repository = createIngestStateRepository({ wikiRepositoryV2: createWikiRepositoryV2({ postgresWikiStore: store }) });
    return createIngestResultPersistenceService({ ingestStateRepository: repository,
      refreshCommittedCompanyDirectoryClassification: async () => { classifications++; return { ok: true }; },
      enqueueAutoLintJob: async () => { lints++; return { ok: true }; }, audit: { record: async () => {} } });
  };
  await query("INSERT INTO wiki_jobs(id,status,lease_id,lease_expires_at) VALUES ('retention-job','running','first',clock_timestamp()+interval '5 minutes')");
  const run = (input, leaseId, context = {}) => createService().persistIngestResultsWithStaleRetry({ ...structuredClone(input), context,
    options: { executionLease: { jobId: "retention-job", leaseId } }, includeResponseState: false });
  const payload = { entryType: "资料", entryName: entry.title, background: true, materials: [{ title: source.title, text: source.parsedText }] };
  const context = { executionLease: { jobId: "retention-job", leaseId: "first" }, checkpoint: async patch => {
    const saved = await query("UPDATE wiki_jobs SET checkpoint=COALESCE(checkpoint,'{}'::jsonb)||$1::jsonb WHERE id='retention-job' AND lease_id='first' AND lease_expires_at>clock_timestamp()", [JSON.stringify(patch)]);
    return { ok: saved.rowCount === 1 };
  } };
  context.ingestPublicationIdentity = publicationRequestIdentity(payload, context);
  await run(original, "first", context);
  await query("UPDATE wiki_jobs SET lease_id='second' WHERE id='retention-job'");
  await query("UPDATE wiki_entries SET data=jsonb_set(data,'{companyIntro}','\"后续编辑\"') WHERE id='retention-entry'");
  await query("UPDATE wiki_sources_core SET data=jsonb_set(data,'{parsedText}','\"后续来源更新\"') WHERE id='retention-source'");
  const checkpointData = (await query("SELECT checkpoint FROM wiki_jobs WHERE id='retention-job'")).rows[0].checkpoint;
  assert.ok(checkpointData.ingestPublication);
  const resumedPersistence = createService();
  const resumed = createIngestMaterialsOrchestrationService({
    ingestStateRepository: { mode: "repository", loadContext: async () => assert.fail("must use frozen publication state") },
    ingestMaterial: async () => assert.fail("must not generate again"),
    ingestMarkdownEntry: async () => assert.fail("must not rebuild markdown"),
    persistIngestResultsWithStaleRetry: async input => {
      const result = await resumedPersistence.persistIngestResultsWithStaleRetry(input);
      assert.equal(result.ingestResults[0].autoApproval.duplicate, true); return result;
    },
    enqueueVectorIndexJobsFromResults: async () => {}, audit: { record: async () => {} },
    timeCompanyGeneration: async (_a, _b, _c, _d, run) => run(), throwIfAborted: () => {}
  });
  const replay = await resumed.ingestMaterials(payload, { checkpointData,
    executionLease: { jobId: "retention-job", leaseId: "second" }, checkpoint: async () => assert.fail("do not replace publication snapshot") });
  assert.equal(replay.publicationVersion.versionNo, 1);
  assert.equal(classifications, 1); assert.equal(lints, 1);
  assert.equal((await query("SELECT id FROM wiki_drafts WHERE id='retention-draft'")).rowCount, 0);
  assert.equal((await query("SELECT data FROM wiki_entries WHERE id='retention-entry'")).rows[0].data.companyIntro, "后续编辑");
  assert.equal((await query("SELECT data FROM wiki_sources_core WHERE id='retention-source'")).rows[0].data.parsedText, "后续来源更新");
  const changed = structuredClone(original);
  changed.state.entries[0].companyIntro = changed.ingestResults[0].draft.companyIntro = "重试产生的新正文";
  let retainedId;
  await assert.rejects(run(changed, "second"), error => { retainedId = error.retainedDraftId; return error.code === "PUBLICATION_INPUT_CHANGED" && Boolean(retainedId); });
  const retained = (await query("SELECT data FROM wiki_drafts WHERE id=$1", [retainedId])).rows[0].data;
  assert.equal(retained.companyIntro, "重试产生的新正文");
  assert.equal(retained.executionRetention.originalDraftId, draft.id);
  assert.match(retained.executionRetention.reason, /不同输入/);
  assert.notEqual(retained.sourceIds[0], source.id);
  assert.equal((await query("SELECT data FROM wiki_sources_core WHERE id='retention-source'")).rows[0].data.parsedText, "后续来源更新");
  await query(`CREATE FUNCTION delay_retention_draft() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.id='retention-expiry-draft' THEN PERFORM pg_sleep(0.4); END IF; RETURN NEW; END $$`);
  await query("CREATE TRIGGER delay_retention_draft AFTER INSERT OR UPDATE ON wiki_drafts FOR EACH ROW EXECUTE FUNCTION delay_retention_draft()");
  await query("UPDATE wiki_jobs SET lease_id='expiring',lease_expires_at=clock_timestamp()+interval '200 milliseconds' WHERE id='retention-job'");
  const expiring = structuredClone(original);
  expiring.state.entries[0].id = expiring.ingestResults[0].autoApproval.entryId = "retention-expiry-entry";
  expiring.ingestResults[0].draft.id = "retention-expiry-draft";
  let expiredRetained;
  await assert.rejects(run(expiring, "expiring"), error => { expiredRetained = error.retainedDraftId; return error.code === "JOB_EXECUTION_LEASE_LOST" && Boolean(expiredRetained); });
  assert.equal((await query("SELECT id FROM wiki_drafts WHERE id='retention-expiry-draft'")).rowCount, 0);
  assert.equal((await query("SELECT data FROM wiki_drafts WHERE id=$1", [expiredRetained])).rows[0].data.companyIntro, "初始正文");
  assert.equal((await query("SELECT data FROM wiki_sources_core WHERE id='retention-source'")).rows[0].data.parsedText, "后续来源更新");
  await query("DROP TRIGGER delay_retention_draft ON wiki_drafts");
  assert.equal((await query("SELECT id FROM wiki_entry_versions WHERE entry_id='retention-entry'")).rowCount, 1);
}
module.exports = { verifyIngestReceiptRetention };
