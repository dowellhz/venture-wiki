"use strict";

const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { mkdtemp, readFile, rm, utimes, writeFile } = require("node:fs/promises");
const { createEntryContentStore } = require("../../entry/entry-content-store.js");
const { createSourceContentStore } = require("../../storage/source/source-content-store.js");
const {
  createPostgresContentObjectReferenceStore
} = require("../../storage/postgres/content/postgres-content-object-reference-store.js");
const {
  createContentObjectRetentionFileStore
} = require("../../storage/content/content-object-retention-file-store.js");
const {
  createContentObjectRetentionService
} = require("../../storage/content/content-object-retention-service.js");
const {
  createFinancingSourceRetentionFileStore
} = require("../../storage/content/financing-source-retention-file-store.js");
const {
  createFinancingCandidateSourceStore
} = require("../../radar-company/financing-candidate-source-store.js");
const {
  createFinancingSourceAcknowledgementRetentionService
} = require("../../storage/content/financing-source-ack-retention-service.js");

const DAY = 86400000;

async function verifyContentObjectRetention({ pool, query }) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-object-retention-"));
  const entryStore = createEntryContentStore({ dataDir });
  const sourceStore = createSourceContentStore({ dataDir });
  const fileStore = createContentObjectRetentionFileStore({ dataDir });
  const nowMs = Date.now();
  try {
    const entry = await entryStore.writeContent("retained-entry", "body.md", "retained entry body");
    const source = await sourceStore.writeContent("retained-source", "body.txt", "retained source body");
    const state = await entryStore.writeContent("state-entry", "body.md", "state fallback body");
    const orphan = await entryStore.writeContent("orphan-entry", "body.md", "orphan entry body");
    const isolatedReference = await sourceStore.writeContent("isolated-reference", "body.txt", "isolated referenced body");
    const isolatedOrphan = await sourceStore.writeContent("isolated-orphan", "body.txt", "isolated orphan body");
    for (const item of [entry, source, state, orphan, isolatedReference, isolatedOrphan]) {
      const file = path.join(dataDir, item.ref);
      const old = new Date(nowMs - 60 * DAY);
      await require("node:fs/promises").utimes(file, old, old);
    }
    await fileStore.quarantineObject(isolatedReference.ref, nowMs - 40 * DAY);
    await fileStore.quarantineObject(isolatedOrphan.ref, nowMs - 40 * DAY);
    await query("INSERT INTO wiki_entries(id,data) VALUES('object-retention-entry',$1::jsonb)",
      [JSON.stringify({ companyIntroRef: entry.ref })]);
    await query(`INSERT INTO wiki_industry_reports(id,entry_id,report_ref,data)
      VALUES('object-retention-report','object-retention-report-entry',$1,'{}')`, [isolatedReference.ref]);
    await query("INSERT INTO wiki_entry_versions(id,snapshot) VALUES('object-retention-version',$1::jsonb)",
      [JSON.stringify({ sources: [{ parsedTextRef: source.ref }] })]);
    await writeFile(path.join(dataDir, "state.json"), JSON.stringify({ entries: [{ companyIntroRef: state.ref }] }));

    const referenceStore = createPostgresContentObjectReferenceStore({
      query,
      withClient: async action => {
        const client = await pool.connect();
        try { return await action(client); }
        finally { client.release(); }
      }
    });
    const service = createContentObjectRetentionService({
      referenceStore,
      fileStore,
      readFallbackState: async () => JSON.parse(await require("node:fs/promises").readFile(
        path.join(dataDir, "state.json"), "utf8")),
      config: { enabled: true, minimumAgeMs: 30 * DAY, quarantineAgeMs: 30 * DAY,
        batchSize: 20, maxBytes: 1024 * 1024, maxReferences: 1000 },
      now: () => nowMs
    });
    const preview = await service.preview();
    assert.equal(preview.ok, true);
    assert.equal(preview.referenceScope, "postgres-current-schema+state-snapshot");
    assert.deepEqual(preview.candidates.quarantine.map(item => item.ref), [orphan.ref]);
    assert.deepEqual(preview.candidates.delete.map(item => item.ref), [isolatedOrphan.ref]);

    const cleaned = await service.cleanup();
    assert.equal(cleaned.deletedFiles, 1);
    assert.equal(cleaned.quarantinedFiles, 1);
    assert.equal(await entryStore.readContent(entry.ref), "retained entry body");
    assert.equal(await sourceStore.readContent(source.ref), "retained source body");
    assert.equal(await entryStore.readContent(state.ref), "state fallback body");
    assert.equal(await sourceStore.readContent(isolatedReference.ref), "isolated referenced body");
    assert.equal(await entryStore.readContent(orphan.ref), "orphan entry body");
    await assert.rejects(sourceStore.readContent(isolatedOrphan.ref), error => error?.code === "ENOENT");
    await verifyPendingFinancingSourceProtection({ dataDir, pool, query, nowMs });
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
}

async function verifyPendingFinancingSourceProtection({ dataDir, pool, query, nowMs }) {
  const sourceStore = createFinancingCandidateSourceStore({
    sourceDir: path.join(dataDir, "financing-radar-sources")
  });
  const progress = { version: 1, inputRevision: "a".repeat(64), requestKey: "b".repeat(64),
    urls: ["https://example.invalid/pending"], completed: [{ url: "https://example.invalid/pending",
      sourceUrl: "https://example.invalid/final" }], failures: [],
    fetchBudget: { version: 1, attempts: ["https://example.invalid/pending"] } };
  const saved = await sourceStore.storeRadarCandidateSourceSnapshot({
    id: "pending-retention-candidate",
    companyName: "Pending Retention",
    sourceUrl: "https://example.invalid/pending"
  }, "pending source body", {
    retentionIdentity: { candidateKey: "pending-retention-candidate", leaseId: "expired", version: 3 },
    retentionProgress: progress
  });
  const sourcePath = path.join(dataDir, saved.ref);
  const old = new Date(nowMs - 60 * DAY);
  await utimes(sourcePath, old, old);
  const referenceStore = createPostgresContentObjectReferenceStore({
    query,
    withClient: async action => {
      const client = await pool.connect();
      try { return await action(client); } finally { client.release(); }
    },
    matchNeedle: "financing-radar-sources/"
  });
  const service = createContentObjectRetentionService({
    referenceStore,
    fileStore: createFinancingSourceRetentionFileStore({ dataDir }),
    config: { enabled: true, minimumAgeMs: 30 * DAY, quarantineAgeMs: 30 * DAY,
      batchSize: 20, maxBytes: 1024 * 1024, maxReferences: 1000 },
    now: () => nowMs
  });
  const preview = await service.preview();
  assert.equal(preview.referenceScope, "postgres-current-schema+local-recovery");
  assert.equal(preview.candidates.quarantine.some(item => item.ref === saved.ref), false);
  const cleaned = await service.cleanup();
  assert.equal(cleaned.quarantinedFiles, 0);
  assert.equal(await sourceStore.readRadarCandidateSourceSnapshot(saved.snapshot), "pending source body");
  const ids = await sourceStore.listSourceRetentionIntents({ limit: 1, scanLimit: 20 });
  await sourceStore.closeSourceRetentionScan();
  assert.equal(ids.length, 1);
  await sourceStore.acknowledgeSourceRetentionIntent(ids[0]);
  const acknowledgement = path.join(dataDir, "financing-radar-sources", `${ids[0]}.retained.json`);
  await utimes(acknowledgement, old, old);
  const acknowledgementRetention = createFinancingSourceAcknowledgementRetentionService({
    fileStore: createFinancingSourceRetentionFileStore({ dataDir }),
    config: { enabled: true, minimumAgeMs: 30 * DAY, batchSize: 20, maxBytes: 1024 * 1024 },
    now: () => nowMs
  });
  assert.equal((await acknowledgementRetention.cleanup()).compacted, 1);
  assert.equal(JSON.parse(await readFile(acknowledgement, "utf8")).version, 3);
  assert.equal((await service.cleanup()).quarantinedFiles, 0);
  assert.equal(await sourceStore.readRadarCandidateSourceSnapshot(saved.snapshot), "pending source body");
}

module.exports = { verifyContentObjectRetention };
