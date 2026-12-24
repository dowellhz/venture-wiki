"use strict";
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../../../shared/derived-artifact-model.js");
const { Result } = require("../../../shared/result.js");

function publicationInputHash({ entry, relatedEntries, sources, pipeline, publicationEffects }) {
  return createHash("sha256").update(stableSerialize({ version: 1, entry, relatedEntries, sources, pipeline, publicationEffects })).digest("hex");
}

async function lockPublicationReceipt(client, { draftId, inputHash }) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`entry-publication:${draftId}`]);
  const saved = (await client.query("SELECT input_hash, entry_id, result FROM wiki_entry_publication_receipts WHERE draft_id=$1", [draftId])).rows?.[0];
  if (saved) {
    if (saved.input_hash !== inputHash) return Result.fail("该草稿已有不同输入的发布提交，禁止重放覆盖", { code: "PUBLICATION_INPUT_CHANGED", retryable: false });
    if (!saved.result?.ok || saved.result.entryId !== saved.entry_id || !saved.result.publicationVersion?.id) {
      return Result.fail("发布回执不完整，保留当前内容并核对", { code: "PUBLICATION_RECEIPT_INVALID", retryable: false });
    }
    const exists = await client.query("SELECT id FROM wiki_entries WHERE id=$1", [saved.entry_id]);
    if (!exists.rows?.length) return Result.fail("已发布条目已删除，禁止重放重建", {
      code: "PUBLICATION_ENTRY_DELETED", entryId: saved.entry_id, retryable: false
    });
    return Result.ok({ receipt: { ...saved.result, duplicate: true } });
  }
  const historical = await client.query(`SELECT id FROM wiki_jobs WHERE job_type='entry-publication-effects'
    AND payload->'event'->>'draftId'=$1 LIMIT 1`, [draftId]);
  if (historical.rows?.length) return Result.fail("历史发布缺少提交回执，需要核对已有结果", {
    code: "PUBLICATION_RECEIPT_MIGRATION_REQUIRED", retryable: false
  });
  return Result.ok({ receipt: null });
}

async function savePublicationReceipt(client, { draftId, inputHash, result }) {
  const version = result.publicationVersion;
  const receipt = { ok: true, entryId: result.entryId, mergedIntoEntryId: result.mergedIntoEntryId,
    skippedEntryId: result.skippedEntryId, publicationJobId: result.publicationJobId,
    publicationVersion: { ok: true, id: version.id, entryId: version.entryId, versionNo: version.versionNo } };
  await client.query(`INSERT INTO wiki_entry_publication_receipts(draft_id,input_hash,entry_id,result)
    VALUES ($1,$2,$3,$4::jsonb)`, [draftId, inputHash, result.entryId, JSON.stringify(receipt)]);
}
module.exports = { publicationInputHash, lockPublicationReceipt, savePublicationReceipt };
