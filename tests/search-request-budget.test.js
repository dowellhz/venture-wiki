"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createSearchRequestBudget } = require("../browser-search/search-request-budget.js");

test("search request budget expires through an injected scheduler", () => {
  let expire;
  let cancelled = false;
  const budget = createSearchRequestBudget({
    timeoutMs: 123,
    schedule: (run, delay) => { expire = run; assert.equal(delay, 123); return "timer"; },
    cancel: (timer) => { assert.equal(timer, "timer"); cancelled = true; }
  });
  assert.equal(budget.signal.aborted, false);
  expire();
  assert.equal(budget.expired, true);
  assert.equal(budget.signal.aborted, true);
  budget.dispose();
  assert.equal(cancelled, true);
});

test("search request budget follows parent cancellation without reporting expiry", () => {
  const parent = new AbortController();
  const budget = createSearchRequestBudget({ parentSignal: parent.signal, schedule: () => "timer", cancel: () => {} });
  parent.abort();
  assert.equal(budget.signal.aborted, true);
  assert.equal(budget.expired, false);
  budget.dispose();
});
