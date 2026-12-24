"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { materialIndexSourceVersion } = require("../ingest/material/material-index-source-version.js");
const { runMaterialVectorIndexJob } = require("../ingest/material/material-vector-index-job.js");
test("material input version ignores derived index/lint projections but tracks source changes", () => {
  const source = { id: "s", title: "title", assets: [{ hash: "a" }], fileVersion: 1 };
  const version = materialIndexSourceVersion(source);
  assert.equal(materialIndexSourceVersion({ ...source, vectorIndex: { status: "running" }, lintSourceVersion: "x", lintContentHash: "y" }), version);
  for (const patch of [{ title: "new" }, { fileVersion: 2 }, { assets: [{ hash: "b" }] }, { archivePath: "/new" }]) {
    assert.notEqual(materialIndexSourceVersion({ ...source, ...patch }), version);
  }
});
test("worker binds running and completion state to the source snapshot before local defaults", async () => {
  const source = { id: "s", title: "title" }, states = [];
  await runMaterialVectorIndexJob({
    job: { id: "job", payload: { sourceId: "s", archivePath: "/archive" } },
    readSourceById: async () => source,
    materialVectorIndexer: { indexArchivedMaterial: async input => {
      assert.equal(input.sourceVersion, materialIndexSourceVersion(source)); return { ok: true };
    } },
    writeSourceVectorIndexState: async (_id, state) => { states.push(state); return { ok: true }; }
  });
  assert.equal(states.length, 2);
  for (const state of states) assert.equal(state.sourceVersion, materialIndexSourceVersion(source));
  assert.equal(source.archivePath, undefined);
});
