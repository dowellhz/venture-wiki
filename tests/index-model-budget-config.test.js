"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { getIndexModelBudgetConfig } = require("../shared/runtime-config.js");
test("index budget runtime defaults and explicit settings stay separate from editable env", () => {
  assert.deepEqual(getIndexModelBudgetConfig({}), { maxCalls: 64, maxTokens: 2000000, maxDurationMs: 172800000, outputTokenLimit: 8192 });
  assert.equal(getIndexModelBudgetConfig({ INDEX_MODEL_BUDGET_MAX_CALLS: "2" }).maxCalls, 2);
  for (const value of ["0", "-1", "1.5", "NaN", "Infinity"]) {
    assert.throws(() => getIndexModelBudgetConfig({ INDEX_MODEL_BUDGET_MAX_CALLS: value }), /Invalid/);
  }
});
test("formal Wiki Store exposes index budget APIs without starting a connection", () => {
  const { createPostgresWikiStore } = require("../storage/postgres/postgres-wiki-store.js");
  const store = createPostgresWikiStore({ databaseUrl: "", indexBudgetPolicy: getIndexModelBudgetConfig({}) });
  assert.equal(typeof store.openIndexModelBudget, "function");
  assert.equal(typeof store.writeIndexModelBudget, "function");
});
