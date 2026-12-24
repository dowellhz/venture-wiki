"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { runReconcile } = require("../scripts/reconcile-us-company-investor-registry.js");
const { createPostgresWikiStoreApi } = require("../storage/postgres/wiki-store/postgres-wiki-store-api.js");

test("investor registry reconciliation ensures schema and forwards execute mode", async () => {
  const calls = [];
  const expected = { ok: true, executed: true };
  const result = await runReconcile({
    execute: true,
    store: {
      ensureSchema: async () => calls.push("ensureSchema"),
      reconcileUsCompanyInvestorRegistry: async (options) => {
        calls.push(options);
        return expected;
      }
    }
  });
  assert.equal(result, expected);
  assert.deepEqual(calls, ["ensureSchema", { execute: true }]);
});

test("Postgres wiki store API exposes investor registry reconciliation", async () => {
  const noopGroup = new Proxy({}, { get: () => async () => {} });
  const expected = { ok: true };
  const reconcileUsCompanyInvestorRegistry = async () => expected;
  const api = createPostgresWikiStoreApi({
    lifecycle: noopGroup,
    state: noopGroup,
    jobs: noopGroup,
    appState: noopGroup,
    directory: noopGroup,
    industryPapers: noopGroup,
    weeklyFinancing: noopGroup,
    entries: noopGroup,
    sources: noopGroup,
    drafts: noopGroup,
    commits: noopGroup,
    radar: noopGroup,
    usCompany: new Proxy({ reconcileUsCompanyInvestorRegistry }, { get: (target, key) => target[key] || (async () => {}) }),
    lint: noopGroup,
    versions: noopGroup,
    audit: noopGroup,
    syncState: async () => {},
    isEnabled: () => true
  });
  assert.equal(api.reconcileUsCompanyInvestorRegistry, reconcileUsCompanyInvestorRegistry);
  assert.equal(await api.reconcileUsCompanyInvestorRegistry(), expected);
});
