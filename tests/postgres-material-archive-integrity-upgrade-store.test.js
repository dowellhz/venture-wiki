"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresMaterialArchiveIntegrityUpgradeStore
} = require("../storage/postgres/content/postgres-material-archive-integrity-upgrade-store.js");

function fixture({ current = { id: "s1", archivePath: "/archive/s1" }, update = true } = {}) {
  const calls = [];
  const client = { query: async (text, params = []) => {
    calls.push({ text, params });
    if (/SELECT id,data FROM wiki_sources_core\s+WHERE id>/.test(text)) return { rows: [
      { id: "s1", data: { id: "wrong", archivePath: "/archive/s1" } }
    ] };
    if (/WHERE id=\$1 FOR UPDATE/.test(text)) return { rows: current ? [{ id: "s1", data: structuredClone(current) }] : [] };
    if (/UPDATE wiki_sources_core SET/.test(text)) return { rows: update ? [{ id: "s1", data: JSON.parse(params[1]) }] : [] };
    return { rows: [] };
  } };
  const store = createPostgresMaterialArchiveIntegrityUpgradeStore({
    withClient: action => action(client), stableHash: value => `hash:${value.archiveContentHash || ""}`
  });
  return { store, calls };
}

test("postgres material archive upgrade reader selects only bounded legacy sources", async () => {
  const f = fixture();
  const result = await f.store.readLegacyMaterialArchives({ afterId: "s0", limit: 1 });
  assert.deepEqual(result.sources, [{ id: "s1", archivePath: "/archive/s1" }]);
  assert.equal(result.nextAfterId, "s1");
  assert.equal(result.hasMore, true);
  assert.match(f.calls[0].text, /archiveRevision/);
  assert.match(f.calls[0].text, /archiveContentHash/);
  assert.deepEqual(f.calls[0].params, ["s0", 1]);
});

test("postgres material archive upgrade binds the digest only to the exact source snapshot", async () => {
  const f = fixture();
  const digest = "a".repeat(64);
  const result = await f.store.bindMaterialArchiveIntegrity({ source: { id: "s1", archivePath: "/archive/s1" },
    archiveContentHash: digest });
  assert.equal(result.ok, true);
  assert.equal(result.source.archiveContentHash, digest);
  const update = f.calls.find(call => /UPDATE wiki_sources_core SET/.test(call.text));
  assert.match(update.text, /data=\$4::jsonb/);
  assert.match(update.text, /COALESCE\(data->>'archiveContentHash',''\)=''/);
  assert.equal(update.params[2], `hash:${digest}`);
});

test("postgres material archive upgrade rejects a changed or deleted source", async () => {
  for (const current of [null, { id: "s1", archivePath: "/archive/changed" }]) {
    const f = fixture({ current });
    const result = await f.store.bindMaterialArchiveIntegrity({ source: { id: "s1", archivePath: "/archive/s1" },
      archiveContentHash: "a".repeat(64) });
    assert.equal(result.code, "MATERIAL_ARCHIVE_UPGRADE_SOURCE_CONFLICT");
    assert.equal(f.calls.some(call => call.text === "ROLLBACK"), true);
    assert.equal(f.calls.some(call => /UPDATE wiki_sources_core SET/.test(call.text)), false);
  }
});
