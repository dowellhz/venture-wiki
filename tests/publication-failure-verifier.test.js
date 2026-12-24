"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { verifyPublicationFailures } = require("../scripts/verification/publication-failure-checks.cjs");
test("publication verifier rejects a non-disposable schema before any mutation", async () => {
  let queries = 0;
  await assert.rejects(verifyPublicationFailures({ pool: {}, query: async sql => {
    queries++;
    assert.equal(sql, "SELECT current_schema() AS name");
    return { rows: [{ name: "public" }] };
  } }), /rag_recovery_check/);
  assert.equal(queries, 1);
});
