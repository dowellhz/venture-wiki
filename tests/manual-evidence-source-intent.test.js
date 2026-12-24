"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  compactManualEvidenceSourceIntent,
  createManualEvidenceSourceIntent,
  validateManualEvidenceSourceIntent
} = require("../radar-company/manual-evidence-source-intent.js");
const identity = { candidateKey: "key", leaseId: "old", version: 1 };
const digest = "a".repeat(64);
const snapshot = { version: 1, ref: `financing-radar-sources/${"b".repeat(24)}-${digest}.txt`, digest, byteSize: 4 };
test("source intent binds immutable source and original execution, with stable replay identity", () => {
  const first = createManualEvidenceSourceIntent(identity, snapshot);
  assert.equal(first.ok, true); assert.deepEqual(validateManualEvidenceSourceIntent(first.intent).intent, first.intent);
  const next = createManualEvidenceSourceIntent({ ...identity, leaseId: "new", version: 2 }, snapshot);
  assert.equal(next.intent.id, first.intent.id);
  assert.notEqual(createManualEvidenceSourceIntent({ ...identity, candidateKey: "other" }, snapshot).intent.id, first.intent.id);
  assert.equal(validateManualEvidenceSourceIntent({ ...first.intent, id: "c".repeat(64) }).ok, false);
  assert.equal(validateManualEvidenceSourceIntent({ ...first.intent, version: 2 }).ok, false);
});
test("invalid source and execution identity cannot create recovery intent", () => {
  for (const owner of [null, {}, { ...identity, version: 0 }, { ...identity, candidateKey: "" }]) assert.equal(createManualEvidenceSourceIntent(owner, snapshot).ok, false);
  assert.equal(createManualEvidenceSourceIntent(identity, { ...snapshot, ref: "../bad" }).ok, false);
});
test("version two binds the completed stage and original work version without overwriting another execution", () => {
  const progress = { version: 1, inputRevision: "a".repeat(64), requestKey: "b".repeat(64), urls: ["https://one.test/"],
    completed: [{ url: "https://one.test/", sourceUrl: "https://redirect.test/" }], failures: [], fetchBudget: { version: 1, attempts: ["https://one.test/"] } };
  const first = createManualEvidenceSourceIntent(identity, snapshot, progress);
  assert.equal(first.intent.version, 2); assert.deepEqual(validateManualEvidenceSourceIntent(first.intent).intent, first.intent);
  assert.notEqual(createManualEvidenceSourceIntent({ ...identity, version: 2 }, snapshot, progress).intent.id, first.intent.id);
  assert.notEqual(createManualEvidenceSourceIntent(identity, snapshot, { ...progress, completed: [] }).intent.id, first.intent.id);
  const changed = structuredClone(first.intent); changed.progress.fetchBudget.attempts = [];
  assert.equal(validateManualEvidenceSourceIntent(changed).ok, false);
  assert.equal(createManualEvidenceSourceIntent(identity, snapshot, { ...progress, fetchBudget: null }).ok, false);
});
test("completed version two intent compacts to an integrity-bound version three tombstone", () => {
  const progress = { version: 1, inputRevision: "a".repeat(64), requestKey: "b".repeat(64), urls: ["https://one.test/"],
    completed: [{ url: "https://one.test/", sourceUrl: "https://redirect.test/" }], failures: [], fetchBudget: { version: 1, attempts: ["https://one.test/"] } };
  const original = createManualEvidenceSourceIntent(identity, snapshot, progress).intent;
  const compacted = compactManualEvidenceSourceIntent(original);
  assert.equal(compacted.ok, true);
  assert.equal(compacted.intent.version, 3);
  assert.equal(compacted.intent.id, original.id);
  assert.equal(compacted.intent.progress, undefined);
  assert.deepEqual(validateManualEvidenceSourceIntent(compacted.intent).intent, compacted.intent);
  assert.equal(validateManualEvidenceSourceIntent({ ...compacted.intent, compactionDigest: "c".repeat(64) }).ok, false);
  assert.equal(compactManualEvidenceSourceIntent(compacted.intent).ok, false);
});
