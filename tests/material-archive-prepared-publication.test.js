"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPreparedArchivePublisher } = require("../ingest/material/material-archive-publication.js");
const receipt = { version: 1, pendingPath: "/archive/.pending-s--r", source: { id: "s", archivePath: "/archive/s--r", archiveContentHash: "hash" } };
function fixture({ published = false, pendingValid = true, finalValid = true, renameError, statError } = {}) {
  const reads = []; let renames = 0;
  const publish = createPreparedArchivePublisher({ rootDir: "/archive", fileSystem: {
    lstat: async () => { if (statError) throw statError; if (!published) throw Object.assign(new Error("missing"), { code: "ENOENT" }); },
    rename: async () => { renames++; if (renameError) { published = true; throw renameError; } published = true; }
  }, verify: async ({ source, readPath }) => { reads.push(readPath || source.archivePath); return { ok: readPath ? pendingValid : published && finalValid, code: "INTEGRITY" }; } });
  return { publish, reads, renames: () => renames };
}
test("prepared publication validates pending bytes before rename and verifies final bytes", async () => {
  const f = fixture(); assert.equal((await f.publish(receipt)).ok, true);
  assert.equal(f.renames(), 1); assert.deepEqual(f.reads, [receipt.pendingPath, receipt.source.archivePath]);
});
test("already published generation is verified without another rename", async () => {
  const f = fixture({ published: true }); assert.equal((await f.publish(receipt)).ok, true); assert.equal(f.renames(), 0);
});
test("corrupt pending or final generation never gets replaced", async () => {
  for (const options of [{ pendingValid: false }, { published: true, finalValid: false }]) {
    const f = fixture(options); assert.equal((await f.publish(receipt)).ok, false); assert.equal(f.renames(), 0);
  }
});
test("rename uncertainty is resolved by verifying the same published generation", async () => {
  const f = fixture({ renameError: Object.assign(new Error("taken over"), { code: "ENOENT" }) });
  assert.equal((await f.publish(receipt)).ok, true); assert.equal(f.renames(), 1);
});
test("permission failure and cancellation cannot become a new publication", async () => {
  const denied = fixture({ statError: Object.assign(new Error("denied"), { code: "EACCES" }) });
  assert.equal((await denied.publish(receipt)).code, "EACCES"); assert.equal(denied.reads.length, 0);
  const f = fixture(); let checks = 0;
  assert.equal((await f.publish(receipt, { assertActive: () => { if (++checks === 2) throw new Error("cancelled"); } })).ok, false);
  assert.equal(f.renames(), 0);
});
test("prepared receipt cannot publish outside its root or from a different pending directory", async () => {
  for (const change of [{ source: { ...receipt.source, archivePath: "/elsewhere/s--r" } }, { pendingPath: "/archive/other" }]) {
    const f = fixture(); assert.equal((await f.publish({ ...receipt, ...change })).code, "ARCHIVE_PREPARED_INVALID");
    assert.equal(f.reads.length, 0); assert.equal(f.renames(), 0);
  }
});
