"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { archiveInputRevision, verifyPublishedMaterialArchive } = require("../ingest/material/material-archive-recovery.js");
const { createArchiveIndexStep } = require("../ingest-pipeline/archive-index-step.js");
const { createIngestCheckpointManager } = require("../ingest-pipeline/ingest-checkpoint.js");
function input() { return { source: { id: "s", title: "Acme" }, material: { text: "body" }, companyName: "Acme", cleanedText: "body" }; }
test("archive revision tracks inputs but ignores previous derived archive receipt", () => {
  const base = input(); const revision = archiveInputRevision(base);
  assert.equal(archiveInputRevision({ ...base, source: { ...base.source, archivePath: "/old", assets: [], vectorIndex: {} } }), revision);
  assert.notEqual(archiveInputRevision({ ...base, cleanedText: "new" }), revision);
  assert.notEqual(archiveInputRevision({ ...base, material: { ...base.material, assets: [{ dataBase64: "AA==" }] } }), revision);
});
test("confirmed archive checkpoint restores across managers without repeating archive or queue preparation", async () => {
  let persisted = {}, archives = 0, verified = 0;
  const materialArchive = { archiveMaterial: async ({ source }) => { archives++; source.archiveRevision = "r"; source.archiveContentHash = "h"; return "/archive"; },
    verifyArchive: async source => { verified++; assert.equal(source.archivePath, "/archive"); return { ok: true }; } };
  const step = createArchiveIndexStep({ materialArchive, enqueuePersistedJob: async () => ({ ok: true }) });
  const first = await step.archiveAndIndexMaterial({ ...input(), resume: { checkpointKey: "m", checkpointManager: createIngestCheckpointManager({ checkpoint: async patch => { persisted = structuredClone(patch); return { ok: true }; } }) } });
  const next = input();
  const result = await step.archiveAndIndexMaterial({ ...next, resume: { checkpointKey: "m", checkpointManager: createIngestCheckpointManager({ checkpointData: persisted }) } });
  assert.equal(result.restored, true); assert.equal(archives, 1); assert.equal(verified, 1);
  assert.deepEqual(result.vectorIndexJob, first.vectorIndexJob); assert.equal(next.source.archivePath, "/archive");
});
test("checkpoint failure propagates while preserving published source receipt", async () => {
  const step = createArchiveIndexStep({ materialArchive: { archiveMaterial: async () => "/published" }, enqueuePersistedJob: async () => ({ ok: true }) });
  const request = input();
  await assert.rejects(step.archiveAndIndexMaterial({ ...request, resume: { checkpointKey: "m", checkpointManager: createIngestCheckpointManager({ checkpoint: async () => { throw new Error("save lost"); } }) } }), /save lost/);
  assert.equal(request.source.archivePath, "/published");
});
test("archive receipt verification refuses unbound paths before reading files", async () => {
  let reads = 0;
  const result = await verifyPublishedMaterialArchive({ source: { archivePath: "/old" }, readManifest: async () => { reads++; } });
  assert.equal(result.ok, false); assert.equal(reads, 0);
});

test("invalid restored archive is retained for inspection and never silently regenerated", async () => {
  const request = input(); let archives = 0;
  const checkpointData = { ingestMaterials: { m: { archiveReceipt: { version: 1, inputRevision: archiveInputRevision(request), source: { id: "s", archivePath: "/saved" }, result: { ok: true } } } } };
  const step = createArchiveIndexStep({ materialArchive: { archiveMaterial: async () => { archives++; }, verifyArchive: async () => ({ ok: false, code: "MATERIAL_ARCHIVE_INTEGRITY_FAILED" }) } });
  const result = await step.archiveAndIndexMaterial({ ...request, resume: { checkpointKey: "m", checkpointManager: createIngestCheckpointManager({ checkpointData }) } });
  assert.equal(result.code, "MATERIAL_ARCHIVE_INTEGRITY_FAILED"); assert.equal(archives, 0);
  assert.equal(request.source.archivePath, undefined);
  assert.equal(checkpointData.ingestMaterials.m.archiveReceipt.source.archivePath, "/saved");
});
test("prepared archive checkpoint resumes publication without regenerating archive", async () => {
  const request = input(); let archives = 0, publications = 0;
  const prepared = { version: 1, inputRevision: archiveInputRevision(request), pendingPath: "/pending", source: { id: "s", archivePath: "/saved", archiveRevision: "r", archiveContentHash: "h" } };
  const manager = createIngestCheckpointManager({ checkpointData: { ingestMaterials: { m: { archivePrepared: prepared } } } });
  const step = createArchiveIndexStep({ materialArchive: { archiveMaterial: async () => { archives++; }, publishPreparedArchive: async value => { publications++; assert.deepEqual(value, prepared); return { ok: true }; } } });
  const result = await step.archiveAndIndexMaterial({ ...request, resume: { checkpointKey: "m", checkpointManager: manager } });
  assert.equal(result.ok, true); assert.equal(archives, 0); assert.equal(publications, 1);
  assert.equal(manager.getMaterial("m").archiveReceipt.source.archivePath, "/saved");
});
test("preparation checkpoint failure propagates even when archive errors are normally returned", async () => {
  let published = false;
  const step = createArchiveIndexStep({ materialArchive: { archiveMaterial: async ({ beforePublish }) => {
    await beforePublish({ version: 1, source: { id: "s", archivePath: "/saved" } }); published = true; return "/saved";
  } } });
  await assert.rejects(step.archiveAndIndexMaterial({ ...input(), resume: { checkpointKey: "m", checkpointManager: createIngestCheckpointManager({ checkpoint: async () => { throw new Error("prepare save lost"); } }) } }), /prepare save lost/);
  assert.equal(published, false);
});
