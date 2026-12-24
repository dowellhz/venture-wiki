"use strict";

const assert = require("node:assert/strict");
const { createPostgresEntryCommitStore } = require("../../storage/postgres/postgres-entry-commit-store.js");
const { upsertEntryWithClient } = require("../../storage/postgres/postgres-entry-write-store.js");
const { upsertSourceWithClient } = require("../../storage/postgres/postgres-source-record-access.js");
const { upsertDraftWithClient } = require("../../storage/postgres/postgres-draft-record-access.js");
const { upsertPipelineItemWithClient, stableHash, dateOrNull } = require("../../storage/postgres/postgres-wiki-utils.js");

async function verifyEntryRegenerationCommit({ pool, query }) {
  const withClient = async action => {
    const client = await pool.connect();
    try { return await action(client); }
    finally { client.release(); }
  };
  const options = { stableHash, dateOrNull };
  const store = createPostgresEntryCommitStore({
    withClient,
    prepareEntryForStorage: async entry => {
      const { entryRevision: _revision, ...persistable } = entry;
      return { entry: persistable, industryReport: null };
    },
    upsertEntryWithClient: (client, entry) => upsertEntryWithClient(client, entry, options),
    upsertIndustryReportWithClient: async () => {},
    upsertSourceWithClient: (client, source) => upsertSourceWithClient(client, source, options),
    upsertDraftWithClient: (client, draft) => upsertDraftWithClient(client, draft, options),
    upsertPipelineItemWithClient,
    stableHash,
    dateOrNull
  });

  const entryId = "regeneration-commit-entry";
  const existingSourceId = "regeneration-commit-existing-source";
  const newSourceId = "regeneration-commit-new-source";
  await upsertSourceWithClient(pool, { id: existingSourceId, parsedText: "current source" }, options);
  await upsertEntryWithClient(pool, {
    id: entryId,
    title: "Original",
    type: "公司",
    status: "已发布",
    sourceIds: [existingSourceId]
  }, options);
  const originalRevision = Number((await query("SELECT revision FROM wiki_entries WHERE id=$1", [entryId])).rows[0].revision);
  await query(`UPDATE wiki_entries
    SET data=jsonb_set(data,'{title}',to_jsonb('Concurrent'::text)), title='Concurrent', revision=revision+1
    WHERE id=$1`, [entryId]);

  const conflict = await store.commitRegenerationDraftState({
    entry: {
      id: entryId,
      title: "Stale",
      type: "公司",
      status: "已发布",
      sourceIds: [existingSourceId, newSourceId]
    },
    expectedEntryRevision: originalRevision,
    sources: [
      { id: existingSourceId, parsedText: "stale source" },
      { id: newSourceId, parsedText: "new retained source" }
    ],
    draft: {
      id: "regeneration-commit-retained-draft",
      title: "Visible retained draft",
      type: "公司",
      sourceIds: [existingSourceId, newSourceId]
    },
    pipelineItem: {
      id: "regeneration-commit-retained-pipeline",
      title: "Visible retained draft",
      status: "待更新"
    }
  });
  assert.equal(conflict.code, "ENTRY_REVISION_CONFLICT");
  assert.equal(conflict.contentRetained, true);
  assert.equal((await query("SELECT data->>'title' AS title FROM wiki_entries WHERE id=$1", [entryId])).rows[0].title, "Concurrent");
  assert.equal((await query("SELECT data->>'parsedText' AS text FROM wiki_sources_core WHERE id=$1", [existingSourceId])).rows[0].text, "current source");
  assert.equal((await query("SELECT data->>'parsedText' AS text FROM wiki_sources_core WHERE id=$1", [newSourceId])).rows[0].text, "new retained source");
  const retainedDraft = (await query("SELECT data FROM wiki_drafts WHERE id=$1", [conflict.retainedDraftId])).rows[0].data;
  assert.equal(retainedDraft.regenerationRetention.status, "entry_revision_conflict");
  assert.equal(retainedDraft.regenerationRetention.retryable, true);
  const retainedPipeline = (await query("SELECT data FROM wiki_pipeline_items WHERE id=$1", ["regeneration-commit-retained-pipeline"])).rows[0].data;
  assert.equal(retainedPipeline.status, "待重试");
  assert.equal(retainedPipeline.retryable, true);
  assert.equal(retainedPipeline.retainedDraftId, conflict.retainedDraftId);

  const successEntryId = "regeneration-commit-success-entry";
  await upsertEntryWithClient(pool, { id: successEntryId, title: "Before", type: "公司", status: "已发布", sourceIds: [] }, options);
  const successRevision = Number((await query("SELECT revision FROM wiki_entries WHERE id=$1", [successEntryId])).rows[0].revision);
  const success = await store.commitRegenerationDraftState({
    entry: { id: successEntryId, title: "After", type: "公司", status: "已发布", sourceIds: [] },
    expectedEntryRevision: successRevision,
    draft: { id: "regeneration-commit-success-draft", title: "After", type: "公司", sourceIds: [] },
    pipelineItem: { id: "regeneration-commit-success-pipeline", title: "After", status: "待更新" }
  });
  assert.equal(success.ok, true, success.error);
  const saved = (await query("SELECT data,revision FROM wiki_entries WHERE id=$1", [successEntryId])).rows[0];
  assert.equal(saved.data.title, "After");
  assert.equal(Number(saved.revision), successRevision + 1);
}

module.exports = { verifyEntryRegenerationCommit };
