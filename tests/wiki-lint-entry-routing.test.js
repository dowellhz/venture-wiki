"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readLintEntryRoutes, resolveLintEntryRoute } = require("../quality/wiki-lint-entry-routing.js");
test("shared lint ownership routing requires complete authoritative provenance and preserves cancellation", async () => {
  const row = { entryId: "e", entry: { sourceIds: ["s"] }, sources: [{ id: "s" }], linked: true };
  assert.equal(resolveLintEntryRoute([row], "e").kind, "radar");
  assert.equal(resolveLintEntryRoute([row, row], "e").kind, "blocked");
  assert.equal(resolveLintEntryRoute([{ ...row, sources: [] }], "e").kind, "blocked");
  assert.equal(resolveLintEntryRoute([{ ...row, linked: false, sources: [{ id: "s", origin: "financing_radar" }] }], "e").reason, "candidate_identity_required");
  assert.equal(await readLintEntryRoutes(async () => { throw new Error("offline"); }, ["e"]), null);
  const controller = new AbortController();
  await assert.rejects(readLintEntryRoutes(async () => { controller.abort(); return [row]; }, ["e"], controller.signal));
});
