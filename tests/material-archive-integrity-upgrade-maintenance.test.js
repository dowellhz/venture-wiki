"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createMaterialArchiveIntegrityUpgradeMaintenance
} = require("../ingest/material/material-archive-integrity-upgrade-maintenance.js");

function source(id) { return { id, archivePath: `/archive/${id}` }; }
function plan(id, patch = {}) { return { version: 1, sourceId: id, archivePath: `/archive/${id}`,
  archiveContentHash: id.padEnd(64, "a").slice(0, 64), fileCount: 2, totalBytes: 20, ...patch }; }

test("material archive integrity maintenance dry-run is bounded and does not mutate", async () => {
  const calls = [];
  const service = createMaterialArchiveIntegrityUpgradeMaintenance({
    repository: {
      readLegacyMaterialArchives: async options => {
        calls.push(["read", options]);
        return { ok: true, sources: [source("1"), source("2")], nextAfterId: "2", hasMore: true };
      },
      bindMaterialArchiveIntegrity: async () => assert.fail("dry-run bind")
    },
    upgrader: {
      prepare: async item => item.id === "2" ? { ok: false, code: "BROKEN", error: "broken" }
        : { ok: true, plan: plan(item.id) },
      publish: async () => assert.fail("dry-run publish")
    }
  });
  const result = await service.run({ afterId: "0", limit: 2 });
  assert.deepEqual(calls, [["read", { afterId: "0", limit: 2 }]]);
  assert.equal(result.mode, "dry-run");
  assert.equal(result.planned, 1);
  assert.equal(result.blocked, 1);
  assert.equal(result.nextAfterId, "2");
  assert.equal(result.hasMore, true);
});

test("material archive integrity maintenance stops at the aggregate byte budget without advancing past unread work", async () => {
  const service = createMaterialArchiveIntegrityUpgradeMaintenance({
    repository: {
      readLegacyMaterialArchives: async () => ({ ok: true, sources: [source("1"), source("2")], hasMore: false }),
      bindMaterialArchiveIntegrity: async () => assert.fail("dry-run bind")
    },
    upgrader: { prepare: async item => ({ ok: true, plan: plan(item.id, { totalBytes: 20 }) }),
      publish: async () => assert.fail("dry-run publish") }
  });
  const result = await service.run({ maxBytes: 20, maxDurationMs: 1000 });
  assert.equal(result.planned, 1);
  assert.equal(result.limitReached, true);
  assert.equal(result.stopReason, "bytes");
  assert.equal(result.nextAfterId, "1");
  assert.equal(result.hasMore, true);
});

test("material archive integrity maintenance stops before the next item when its duration is exhausted", async () => {
  let time = 0;
  const service = createMaterialArchiveIntegrityUpgradeMaintenance({
    repository: {
      readLegacyMaterialArchives: async () => ({ ok: true, sources: [source("1"), source("2")], hasMore: false }),
      bindMaterialArchiveIntegrity: async () => assert.fail("dry-run bind")
    },
    upgrader: { prepare: async item => { time += 1000; return { ok: true, plan: plan(item.id) }; },
      publish: async () => assert.fail("dry-run publish") },
    now: () => time
  });
  const result = await service.run({ maxBytes: 100, maxDurationMs: 1000 });
  assert.equal(result.planned, 1);
  assert.equal(result.stopReason, "duration");
  assert.equal(result.nextAfterId, "1");
});

test("material archive integrity maintenance resumes a published manifest and binds its receipt", async () => {
  const calls = [];
  const item = source("1"), prepared = plan("1", { alreadyPublished: true });
  const service = createMaterialArchiveIntegrityUpgradeMaintenance({
    repository: {
      readLegacyMaterialArchives: async () => ({ ok: true, sources: [item], nextAfterId: "1", hasMore: false }),
      bindMaterialArchiveIntegrity: async command => { calls.push(["bind", command]); return { ok: true }; }
    },
    upgrader: {
      prepare: async () => ({ ok: true, plan: prepared }),
      publish: async value => { calls.push(["publish", value]); return { ok: true, recoveredFromPublishedManifest: true }; }
    }
  });
  const result = await service.run({ execute: true });
  assert.equal(result.upgraded, 1);
  assert.equal(result.items[0].alreadyPublished, true);
  assert.equal(result.items[0].recoveredFromPublishedManifest, true);
  assert.deepEqual(calls[1], ["bind", { source: item, archiveContentHash: prepared.archiveContentHash }]);
});

test("material archive integrity maintenance exposes a published but unbound receipt", async () => {
  const item = source("1"), prepared = plan("1");
  const service = createMaterialArchiveIntegrityUpgradeMaintenance({
    repository: {
      readLegacyMaterialArchives: async () => ({ ok: true, sources: [item] }),
      bindMaterialArchiveIntegrity: async () => ({ ok: false, code: "SOURCE_CONFLICT", error: "changed" })
    },
    upgrader: { prepare: async () => ({ ok: true, plan: prepared }), publish: async () => ({ ok: true }) }
  });
  const result = await service.run({ execute: true });
  assert.equal(result.blocked, 1);
  assert.equal(result.items[0].contentPublished, true);
  assert.equal(result.items[0].archiveContentHash, prepared.archiveContentHash);
});
