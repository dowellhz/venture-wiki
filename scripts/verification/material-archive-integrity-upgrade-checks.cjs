"use strict";

const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { mkdtemp, mkdir, rm, writeFile } = require("node:fs/promises");
const { stableHash } = require("../../storage/postgres/postgres-wiki-utils.js");
const {
  createPostgresMaterialArchiveIntegrityUpgradeStore
} = require("../../storage/postgres/content/postgres-material-archive-integrity-upgrade-store.js");
const {
  createMaterialArchiveIntegrityUpgrade
} = require("../../ingest/material/material-archive-integrity-upgrade.js");
const {
  createMaterialArchiveIntegrityUpgradeMaintenance
} = require("../../ingest/material/material-archive-integrity-upgrade-maintenance.js");
const { verifyPublishedMaterialArchive } = require("../../ingest/material/material-archive-recovery.js");

async function verifyMaterialArchiveIntegrityUpgrade({ pool, query }) {
  const root = await mkdtemp(path.join(os.tmpdir(), "material-archive-integrity-upgrade-"));
  const archivePath = path.join(root, "legacy-source");
  const source = { id: "legacy-archive-source", title: "Legacy", archivePath };
  try {
    await mkdir(path.join(archivePath, "public-pages"), { recursive: true });
    await writeFile(path.join(archivePath, "uploaded.md"), "legacy uploaded\n");
    await writeFile(path.join(archivePath, "cleaned.md"), "legacy cleaned\n");
    await writeFile(path.join(archivePath, "manifest.json"), JSON.stringify({
      sourceId: source.id, title: source.title, publicPageCount: 0
    }));
    await query(`INSERT INTO wiki_sources_core(id,title,content_hash,data)
      VALUES($1,$2,$3,$4::jsonb)`, [source.id, source.title, stableHash(source), JSON.stringify(source)]);
    const repository = createPostgresMaterialArchiveIntegrityUpgradeStore({
      withClient: async action => {
        const client = await pool.connect();
        try { return await action(client); } finally { client.release(); }
      },
      stableHash
    });
    const first = createMaterialArchiveIntegrityUpgrade();
    const prepared = await first.prepare(source);
    assert.equal(prepared.ok, true, prepared.error);
    assert.equal((await first.publish(prepared.plan)).ok, true);
    assert.equal((await query("SELECT data->>'archiveContentHash' AS hash FROM wiki_sources_core WHERE id=$1", [source.id])).rows[0].hash, null);
    assert.equal((await verifyPublishedMaterialArchive({ source })).ok, true,
      "self-sealed manifest must remain readable before the database receipt is bound");

    const scopedRepository = {
      readLegacyMaterialArchives: async () => {
        const row = (await query(`SELECT data FROM wiki_sources_core WHERE id=$1
          AND COALESCE(data->>'archiveContentHash','')=''`, [source.id])).rows[0];
        return { ok: true, sources: row ? [row.data] : [], nextAfterId: source.id, hasMore: false };
      },
      bindMaterialArchiveIntegrity: repository.bindMaterialArchiveIntegrity
    };
    const maintenance = createMaterialArchiveIntegrityUpgradeMaintenance({
      repository: scopedRepository, upgrader: createMaterialArchiveIntegrityUpgrade()
    });
    const resumed = await maintenance.run({ execute: true, limit: 10 });
    assert.equal(resumed.upgraded, 1);
    assert.equal(resumed.items[0].recoveredFromPublishedManifest, true);
    const bound = (await query("SELECT data,content_hash FROM wiki_sources_core WHERE id=$1", [source.id])).rows[0];
    assert.equal(bound.data.archiveContentHash, prepared.plan.archiveContentHash);
    assert.equal(bound.content_hash, stableHash(bound.data));
    assert.equal((await verifyPublishedMaterialArchive({ source: bound.data })).ok, true);

    const rerun = await maintenance.run({ execute: true, limit: 10 });
    assert.equal(rerun.checked, 0);
    assert.equal(rerun.upgraded, 0);
  } finally {
    await query("DELETE FROM wiki_sources_core WHERE id=$1", [source.id]).catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}

module.exports = { verifyMaterialArchiveIntegrityUpgrade };
