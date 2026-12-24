"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { publicationInputHash, lockPublicationReceipt, savePublicationReceipt } = require("../storage/postgres/entry/postgres-publication-receipt-store.js");
const result = { ok: true, entryId: "entry", publicationVersion: { ok: true, id: "version", entryId: "entry", versionNo: 1 } };
function clientFor({ saved, exists = true, historical = false } = {}) {
  return { query: async sql => ({ rows: sql.includes("FROM wiki_entry_publication_receipts") ? (saved ? [saved] : [])
    : sql.includes("FROM wiki_entries") ? (exists ? [{ id: "entry" }] : [])
      : sql.includes("FROM wiki_jobs") ? (historical ? [{ id: "old-job" }] : []) : [] }) };
}
test("publication input fingerprint is stable across key order but preserves content changes", () => {
  assert.equal(publicationInputHash({ entry: { id: "e", summary: "a" } }), publicationInputHash({ entry: { summary: "a", id: "e" } }));
  assert.notEqual(publicationInputHash({ entry: { summary: "a" } }), publicationInputHash({ entry: { summary: "b" } }));
});
test("receipt rejects changed input, invalid history and deleted targets", async () => {
  const saved = { input_hash: "hash", entry_id: "entry", result };
  const request = { draftId: "draft", inputHash: "hash" };
  assert.equal((await lockPublicationReceipt(clientFor({ saved }), request)).receipt.duplicate, true);
  assert.equal((await lockPublicationReceipt(clientFor({ saved }), { ...request, inputHash: "other" })).code, "PUBLICATION_INPUT_CHANGED");
  assert.equal((await lockPublicationReceipt(clientFor({ saved, exists: false }), request)).code, "PUBLICATION_ENTRY_DELETED");
  assert.equal((await lockPublicationReceipt(clientFor({ saved: { ...saved, result: {} } }), request)).code, "PUBLICATION_RECEIPT_INVALID");
  assert.equal((await lockPublicationReceipt(clientFor({ historical: true }), request)).code, "PUBLICATION_RECEIPT_MIGRATION_REQUIRED");
});
test("receipt retention stores references without version diff bodies and propagates write errors", async () => {
  let persisted;
  await savePublicationReceipt({ query: async (_sql, params) => { persisted = JSON.parse(params[3]); } }, {
    draftId: "draft", inputHash: "hash", result: { ...result, publicationVersion: { ...result.publicationVersion, diff: { body: "sensitive body" } } }
  });
  assert.deepEqual(persisted.publicationVersion, result.publicationVersion);
  const error = new Error("lost acknowledgement");
  await assert.rejects(savePublicationReceipt({ query: async () => { throw error; } }, { draftId: "d", inputHash: "h", result }), value => value === error);
});
