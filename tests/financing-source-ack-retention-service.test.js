"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const os = require("node:os");
const path = require("node:path");
const { mkdtemp, mkdir, readFile, rm, utimes, writeFile } = require("node:fs/promises");
const {
  createManualEvidenceSourceIntent,
  validateManualEvidenceSourceIntent
} = require("../radar-company/manual-evidence-source-intent.js");
const {
  createFinancingSourceRetentionFileStore
} = require("../storage/content/financing-source-retention-file-store.js");
const {
  createFinancingSourceAcknowledgementRetentionService
} = require("../storage/content/financing-source-ack-retention-service.js");

const DAY = 86400000;

test("old acknowledged stage intent compacts without deleting its replay tombstone", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "source-ack-retention-"));
  const sourceRoot = path.join(dataDir, "financing-radar-sources");
  const digest = "a".repeat(64);
  const snapshot = { version: 1, ref: `financing-radar-sources/${"b".repeat(24)}-${digest}.txt`, digest, byteSize: 4 };
  const progress = { version: 1, inputRevision: "c".repeat(64), requestKey: "d".repeat(64), urls: ["https://one.test/"],
    completed: [{ url: "https://one.test/", sourceUrl: "https://redirect.test/" }], failures: [], fetchBudget: { version: 1, attempts: ["https://one.test/"] } };
  const intent = createManualEvidenceSourceIntent({ candidateKey: "candidate", leaseId: "old", version: 2 }, snapshot, progress).intent;
  const target = path.join(sourceRoot, `${intent.id}.retained.json`);
  const nowMs = 100 * DAY;
  try {
    await mkdir(sourceRoot, { recursive: true });
    await writeFile(target, JSON.stringify(intent));
    await utimes(target, new Date(nowMs - 60 * DAY), new Date(nowMs - 60 * DAY));
    const service = createFinancingSourceAcknowledgementRetentionService({
      fileStore: createFinancingSourceRetentionFileStore({ dataDir }),
      config: { enabled: true, minimumAgeMs: 30 * DAY, batchSize: 10, maxBytes: 1024 * 1024 },
      now: () => nowMs
    });
    const preview = await service.preview();
    assert.equal(preview.eligible, 1);
    const result = await service.cleanup();
    assert.equal(result.compacted, 1);
    assert.ok(result.bytesAfter < result.bytesBefore);
    const compacted = JSON.parse(await readFile(target, "utf8"));
    assert.equal(compacted.version, 3);
    assert.equal(compacted.id, intent.id);
    assert.equal(compacted.progress, undefined);
    assert.equal(validateManualEvidenceSourceIntent(compacted).ok, true);
    assert.deepEqual(await service.preview(), { ok: true, dryRun: true, scanned: 1, eligible: 0,
      selectedBytes: 0, limitReached: false, compacted: 0 });
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
