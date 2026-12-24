"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createContentObjectRetentionService
} = require("../storage/content/content-object-retention-service.js");

const DAY = 86400000;
const config = { enabled: true, minimumAgeMs: 7 * DAY, quarantineAgeMs: 30 * DAY,
  batchSize: 10, maxBytes: 1000, maxReferences: 100 };

test("content object retention preserves all database and fallback references", async () => {
  const actions = [];
  const service = createContentObjectRetentionService({
    referenceStore: { readContentObjectReferences: async () => ({ ok: true,
      references: ["objects/entries/database/body"], referenceScope: "postgres-current-schema" }) },
    readFallbackState: async () => ({ sources: [{ parsedTextRef: "objects/sources/state/body" }] }),
    fileStore: mockFiles({ live: [
      file("objects/entries/database/body", 1),
      file("objects/sources/state/body", 1),
      file("objects/entries/orphan/body", 1)
    ], actions }),
    config,
    now: () => 100 * DAY
  });
  const result = await service.cleanup();
  assert.equal(result.ok, true);
  assert.equal(result.referenceScope, "postgres-current-schema+state-snapshot");
  assert.deepEqual(actions, [["quarantine", "objects/entries/orphan/body"]]);
});

test("content object retention only deletes old isolated objects after a fresh reference scan", async () => {
  let scans = 0;
  const actions = [];
  const files = mockFiles({
    live: [file("objects/entries/new-orphan/body", 95 * DAY)],
    quarantined: [
      file("objects/entries/late-reference/body", 1),
      file("objects/sources/old-orphan/body", 1)
    ],
    actions
  });
  const service = createContentObjectRetentionService({
    referenceStore: { readContentObjectReferences: async () => ({ ok: true,
      references: ++scans === 1 ? [] : ["objects/entries/late-reference/body"] }) },
    fileStore: files,
    config,
    now: () => 100 * DAY
  });
  const result = await service.cleanup();
  assert.equal(result.deletedFiles, 1);
  assert.deepEqual(actions, [["delete", "objects/sources/old-orphan/body"]]);
});

test("content object retention refuses mutations when authoritative scan fails", async () => {
  const actions = [];
  const service = createContentObjectRetentionService({
    referenceStore: { readContentObjectReferences: async () => ({ ok: false, code: "SCAN_FAILED", error: "no snapshot" }) },
    fileStore: mockFiles({ live: [file("objects/entries/orphan/body", 1)], actions }),
    config,
    now: () => 100 * DAY
  });
  await assert.rejects(service.cleanup(), { code: "SCAN_FAILED" });
  assert.deepEqual(actions, []);
});

test("retention can include a domain-specific fallback reference collector", async () => {
  const actions = [];
  const ref = "financing-radar-sources/" + "a".repeat(24) + "-" + "b".repeat(64) + ".txt";
  const service = createContentObjectRetentionService({
    referenceStore: { readContentObjectReferences: async () => ({ ok: true, references: [], referenceScope: "database" }) },
    readFallbackState: async () => ({ sourceTextRef: ref }),
    collectFallbackReferences: (value, references) => {
      if (value?.sourceTextRef) references.add(value.sourceTextRef);
    },
    fileStore: mockFiles({ live: [file(ref, 1)], actions }),
    config,
    now: () => 100 * DAY
  });

  const result = await service.cleanup();

  assert.equal(result.scannedReferences, 1);
  assert.deepEqual(actions, []);
});

test("retention preserves objects referenced only by local recovery records", async () => {
  const actions = [];
  const ref = "financing-radar-sources/" + "a".repeat(24) + "-" + "b".repeat(64) + ".txt";
  const files = mockFiles({ live: [file(ref, 1)], actions });
  files.listProtectedReferences = async options => {
    assert.deepEqual(options, { maxReferences: 100 });
    return [ref];
  };
  const service = createContentObjectRetentionService({
    referenceStore: { readContentObjectReferences: async () => ({ ok: true, references: [], referenceScope: "database" }) },
    fileStore: files,
    config,
    now: () => 100 * DAY
  });

  const result = await service.cleanup();

  assert.equal(result.referenceScope, "database+local-recovery");
  assert.equal(result.scannedReferences, 1);
  assert.deepEqual(actions, []);
});

test("retention fails closed when local recovery references cannot be verified", async () => {
  const actions = [];
  const files = mockFiles({ live: [file("orphan", 1)], actions });
  files.listProtectedReferences = async () => {
    throw Object.assign(new Error("corrupt intent"), { code: "FINANCING_SOURCE_RECOVERY_REFERENCE_INVALID" });
  };
  const service = createContentObjectRetentionService({
    referenceStore: { readContentObjectReferences: async () => ({ ok: true, references: [] }) },
    fileStore: files,
    config,
    now: () => 100 * DAY
  });

  await assert.rejects(service.cleanup(), { code: "FINANCING_SOURCE_RECOVERY_REFERENCE_INVALID" });
  assert.deepEqual(actions, []);
});

function file(ref, modifiedAtMs) { return { ref, bytes: 10, modifiedAtMs }; }
function mockFiles({ live = [], quarantined = [], actions }) {
  return {
    listLiveObjects: async () => live,
    listQuarantinedObjects: async () => quarantined,
    quarantineObject: async ref => { actions.push(["quarantine", ref]); return { ok: true, ref }; },
    deleteQuarantinedObject: async ref => { actions.push(["delete", ref]); return { ok: true, ref }; }
  };
}
