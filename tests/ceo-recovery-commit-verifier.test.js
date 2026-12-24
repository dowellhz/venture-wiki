"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  verifyCeoRecoveryCommit
} = require("../scripts/verification/ceo-recovery-commit-checks.cjs");

test("CEO recovery commit verifier rejects non-disposable schemas before writes", async () => {
  let calls = 0;
  await assert.rejects(verifyCeoRecoveryCommit({
    pool: {},
    query: async sql => {
      calls += 1;
      assert.equal(sql, "SELECT current_schema() AS name");
      return { rows: [{ name: "public" }] };
    }
  }), /rag_recovery_check/);
  assert.equal(calls, 1);
});
