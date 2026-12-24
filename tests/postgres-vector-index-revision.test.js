"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { vectorRevisionScopes, readVectorIndexRevision } = require("../storage/postgres/postgres-vector-index-revision.js");

test("vector revisions match company/source intersections with canonical source order", () => {
  assert.deepEqual(vectorRevisionScopes(), [["epoch"], ["global"]]);
  assert.deepEqual(vectorRevisionScopes({ companyName: "A" }), [["epoch"], ["company", "A"]]);
  assert.deepEqual(vectorRevisionScopes({ sourceIds: [" b ", "a", "b", ""] }), [["epoch"], ["source", "a"], ["source", "b"]]);
  assert.deepEqual(vectorRevisionScopes({ companyName: "A", sourceIds: ["b"] }), [["epoch"], ["company-source", "A", "b"]]);
});

test("revision fingerprint preserves bigint precision and distinguishes empty scopes", async () => {
  let revision = "9007199254740992";
  const pool = { query: async (_sql, [scopes]) => ({ rows: JSON.parse(scopes).map(scope => ({ scope, revision })) }) };
  const first = await readVectorIndexRevision(pool, { companyName: "A" });
  revision = "9007199254740993";
  assert.notEqual(await readVectorIndexRevision(pool, { companyName: "A" }), first);
  assert.notEqual(await readVectorIndexRevision(pool, { companyName: "B" }), first);
  await assert.rejects(readVectorIndexRevision({ query: async () => ({ rows: [] }) }), /incomplete/);
});

test("cancelled or failed revision reads never yield a reusable fingerprint", async () => {
  const controller = new AbortController();
  controller.abort(new Error("cancelled"));
  await assert.rejects(readVectorIndexRevision({ query: () => assert.fail("queried") }, { signal: controller.signal }), /cancelled/);
  await assert.rejects(readVectorIndexRevision({ query: async () => { throw new Error("offline"); } }), /offline/);
  const late = new AbortController();
  await assert.rejects(readVectorIndexRevision({ query: async () => {
    late.abort(new Error("late cancel"));
    return { rows: [] };
  } }, { signal: late.signal }), /late cancel/);
});

test("database verifier only accepts an explicit disposable socket target", () => {
  const { validateTarget } = require("../scripts/verification/vector-index-revision-postgres.cjs");
  assert.deepEqual(validateTarget("/tmp", "55439"), { host: "/tmp", port: 55439, database: "postgres" });
  for (const target of [["localhost", "5432"], ["/tmp", "0"], ["/tmp", "65536"], ["/tmp", ""], ["/tmp", "5x"]]) {
    assert.throws(() => validateTarget(...target), /disposable/);
  }
});
