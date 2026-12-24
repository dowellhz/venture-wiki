"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createFinancingSourceRetentionFileStore
} = require("../storage/content/financing-source-retention-file-store.js");
const {
  collectFinancingSourceReferences
} = require("../radar-company/financing-source-reference-service.js");
const {
  createManualEvidenceSourceIntent
} = require("../radar-company/manual-evidence-source-intent.js");

const fileName = `${"a".repeat(24)}-${"b".repeat(64)}.txt`;
const ref = `financing-radar-sources/${fileName}`;

test("financing source references only accept immutable source snapshot paths", () => {
  const references = collectFinancingSourceReferences({
    source: { ref },
    ignored: ["financing-radar-sources/not-a-snapshot.txt", `https://example.test/${ref}`],
    windows: ref.replaceAll("/", "\\")
  });

  assert.deepEqual([...references], [ref]);
});

test("financing source retention lists only snapshots and quarantines without overwriting", async () => {
  const calls = [];
  const sourceRoot = "/data/financing-radar-sources";
  const quarantineRoot = `${sourceRoot}/.retention-quarantine`;
  const fileSystem = {
    readdir: async target => target === sourceRoot
      ? [entry(fileName), entry(`${"c".repeat(64)}.intent.json`), directory(".retention-quarantine")]
      : [entry(fileName)],
    stat: async target => ({ size: target.includes("quarantine") ? 20 : 10, mtimeMs: 5 }),
    mkdir: async target => calls.push(["mkdir", target]),
    link: async (source, target) => calls.push(["link", source, target]),
    utimes: async (target, atime, mtime) => calls.push(["utimes", target, atime.getTime(), mtime.getTime()]),
    unlink: async target => calls.push(["unlink", target])
  };
  const store = createFinancingSourceRetentionFileStore({ dataDir: "/data", fileSystem });

  assert.deepEqual(await store.listLiveObjects(), [{ ref, bytes: 10, modifiedAtMs: 5, quarantined: false }]);
  assert.deepEqual(await store.listQuarantinedObjects(), [{ ref, bytes: 20, modifiedAtMs: 5, quarantined: true }]);
  assert.deepEqual(await store.quarantineObject(ref, 100), { ok: true, ref });
  assert.deepEqual(await store.deleteQuarantinedObject(ref), { ok: true, ref });
  assert.deepEqual(calls, [
    ["mkdir", quarantineRoot],
    ["link", `${sourceRoot}/${fileName}`, `${quarantineRoot}/${fileName}`],
    ["utimes", `${quarantineRoot}/${fileName}`, 100, 100],
    ["unlink", `${sourceRoot}/${fileName}`],
    ["unlink", `${quarantineRoot}/${fileName}`]
  ]);
});

test("financing source retention rejects paths outside the immutable snapshot namespace", async () => {
  const store = createFinancingSourceRetentionFileStore({
    dataDir: "/data",
    fileSystem: { mkdir: async () => assert.fail("invalid ref must fail before IO") }
  });

  await assert.rejects(store.quarantineObject("../escape.txt", 1), { code: "RADAR_SOURCE_REF_INVALID" });
});

test("financing source retention protects valid pending and acknowledged recovery references", async () => {
  const snapshot = { version: 1, ref, digest: "b".repeat(64), byteSize: 10 };
  const intent = createManualEvidenceSourceIntent({ candidateKey: "candidate", leaseId: "old", version: 2 }, snapshot).intent;
  const files = new Map([
    [`${intent.id}.intent.json`, Buffer.from(JSON.stringify(intent))],
    [`${intent.id}.retained.json`, Buffer.from(JSON.stringify(intent))]
  ]);
  const store = createFinancingSourceRetentionFileStore({
    dataDir: "/data",
    fileSystem: { readdir: async () => [...files.keys()].map(entry) },
    readBytes: async target => files.get(target.split("/").at(-1))
  });

  assert.deepEqual(await store.listProtectedReferences({ maxReferences: 1 }), [ref]);
});

test("financing source retention fails closed for corrupt recovery records and reference overflow", async () => {
  const first = { version: 1, ref, digest: "b".repeat(64), byteSize: 10 };
  const secondRef = `financing-radar-sources/${"c".repeat(24)}-${"d".repeat(64)}.txt`;
  const second = { version: 1, ref: secondRef, digest: "d".repeat(64), byteSize: 11 };
  const intents = [
    createManualEvidenceSourceIntent({ candidateKey: "one", leaseId: "old", version: 1 }, first).intent,
    createManualEvidenceSourceIntent({ candidateKey: "two", leaseId: "old", version: 1 }, second).intent
  ];
  const files = new Map(intents.map(intent => [`${intent.id}.intent.json`, Buffer.from(JSON.stringify(intent))]));
  const store = createFinancingSourceRetentionFileStore({
    dataDir: "/data",
    fileSystem: { readdir: async () => [...files.keys()].map(entry) },
    readBytes: async target => files.get(target.split("/").at(-1))
  });
  await assert.rejects(store.listProtectedReferences({ maxReferences: 1 }), {
    code: "FINANCING_SOURCE_RECOVERY_REFERENCE_LIMIT_EXCEEDED"
  });

  const corruptName = `${"e".repeat(64)}.intent.json`;
  const corrupt = createFinancingSourceRetentionFileStore({
    dataDir: "/data",
    fileSystem: { readdir: async () => [entry(corruptName)] },
    readBytes: async () => Buffer.from("{}")
  });
  await assert.rejects(corrupt.listProtectedReferences(), {
    code: "FINANCING_SOURCE_RECOVERY_REFERENCE_INVALID"
  });
});

function entry(name) { return { name, isFile: () => true, isDirectory: () => false }; }
function directory(name) { return { name, isFile: () => false, isDirectory: () => true }; }
