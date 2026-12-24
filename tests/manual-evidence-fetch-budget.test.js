"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { reserveManualEvidenceFetch } = require("../radar-company/manual-evidence-fetch-budget.js");
test("fetch reservation survives retries without mutating the prior ledger", () => {
  let budget;
  for (let i = 0; i < 3; i++) {
    const old = budget;
    const result = reserveManualEvidenceFetch(budget, "https://one.test/");
    assert.equal(result.ok, true); budget = result.budget;
    if (old) assert.equal(old.attempts.length, i);
  }
  assert.equal(reserveManualEvidenceFetch(structuredClone(budget), "https://one.test/").code, "RADAR_EVIDENCE_FETCH_BUDGET_EXHAUSTED");
  assert.equal(reserveManualEvidenceFetch(budget, "https://two.test/").ok, true);
});
test("changing URLs cannot bypass aggregate limit and unknown history is not zero", () => {
  const budget = { version: 1, attempts: Array.from({ length: 60 }, (_, i) => `https://source.test/${i}`) };
  assert.equal(reserveManualEvidenceFetch(budget, "https://new.test/").code, "RADAR_EVIDENCE_FETCH_BUDGET_EXHAUSTED");
  assert.equal(reserveManualEvidenceFetch(null, "https://one.test/", true).code, "RADAR_EVIDENCE_FETCH_HISTORY_REQUIRED");
  assert.equal(reserveManualEvidenceFetch({ version: 1, attempts: [null] }, "https://one.test/").code, "RADAR_EVIDENCE_FETCH_BUDGET_INVALID");
});
