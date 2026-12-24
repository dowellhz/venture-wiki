"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const {
  extractRegenerationSource
} = require("../ingest/regeneration/regeneration-source-extraction-checkpoint.js");
function fixture({ large = false, failSave = false } = {}) {
  let saved = {}, calls = 0, revision = "bytes-v1";
  const artifacts = new Map();
  const service = { describeInput: async () => ({ ok: true, inputRevision: revision }), extractFile: async payload => {
    calls++; assert.equal(payload.expectedInputRevision, revision); return { ok: true, markdown: "body", assets: large ? [{ dataBase64: "A".repeat(300000) }] : [] };
  } };
  const store = { find: async key => ({ ok: true, found: artifacts.has(key), ...artifacts.get(key) }),
    write: async (value, { requestKey }) => { const text = stableSerialize(value); const reference = { kind: "task-artifact-v1", taskId: "task", bytes: Buffer.byteLength(text), digest: createHash("sha256").update(text).digest("hex") };
      artifacts.set(requestKey, { value: structuredClone(value), reference }); return { ok: true, reference }; },
    read: async reference => ({ ok: true, value: [...artifacts.values()].find(item => item.reference.digest === reference.digest)?.value }) };
  const request = patch => ({ documentExtractionService: service, sourceId: "source", payload: { filename: "file" },
    context: { jobId: "task", checkpointData: structuredClone(saved), modelArtifactStore: store, checkpoint: async value => {
      if (failSave) throw new Error("save unavailable"); saved = { ...saved, ...structuredClone(value) }; return { ok: true }; } }, ...patch });
  return { run: patch => extractRegenerationSource(request(patch)), calls: () => calls, saved: () => saved, clear: () => { saved = {}; }, setRevision: value => { revision = value; } };
}
test("source extraction restores matching bytes and invalidates changed input", async () => {
  const f = fixture(); await f.run(); await f.run(); assert.equal(f.calls(), 1);
  f.setRevision("bytes-v2"); await f.run(); assert.equal(f.calls(), 2);
});
test("large extracted attachments recover from owned artifact even when manifest is absent", async () => {
  const f = fixture({ large: true }); const first = await f.run(); f.clear();
  assert.deepEqual(await f.run(), first); assert.equal(f.calls(), 1);
  assert.equal(Object.values(f.saved())[0].artifactsByStage.extracted.result.artifactStorage, "task-artifact-v1");
});
test("unconfirmed extraction save preserves body and warning; corrupt checkpoint never reruns extraction", async () => {
  const failed = fixture({ failSave: true }); const body = await failed.run(); assert.equal(body.markdown, "body"); assert.equal(body.checkpointWarning.code, "DOCUMENT_EXTRACTION_CHECKPOINT_UNCONFIRMED");
  const f = fixture(); await f.run(); Object.values(f.saved())[0].artifactsByStage.extracted.result.markdown = "";
  await assert.rejects(f.run(), { code: "DOCUMENT_EXTRACTION_RESTORE_UNCONFIRMED" }); assert.equal(f.calls(), 1);
});
