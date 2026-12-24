"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildCandidateBudgetWait } = require("../radar-company/financing-candidate-budget-wait-policy.js");

test("candidate preparation waits preserve cumulative attempts and stop at count or time limits", () => {
  const at = new Date("2026-09-28T00:00:00Z");
  const first = buildCandidateBudgetWait(null, { code: "unavailable", error: "storage" }, at, 1000);
  assert.equal(first.budgetWait.attempts, 1);
  assert.equal(Date.parse(first.nextRetryAt), at.getTime() + 1000);
  const third = buildCandidateBudgetWait({ ...first.budgetWait, attempts: 2 }, {}, at, 1000);
  assert.equal(third.budgetWait.exhausted, true);
  assert.equal(third.nextRetryAt, "");
  for (const previous of [{}, { attempts: -1 }, { attempts: 1, startedAt: "2026-09-01" }, { attempts: 1, startedAt: "2026-10-01" }]) {
    assert.equal(buildCandidateBudgetWait(previous, {}, at, 1000).budgetWait.exhausted, true);
  }
});
