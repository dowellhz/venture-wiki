"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntryLookupContractAdapter
} = require("../server/server-entry-lookup-contract-adapter.js");

test("Entry lookup adapter maps repository-shaped reads to versioned queries", async () => {
  const calls = [];
  const adapter = createEntryLookupContractAdapter({
    applicationModuleCatalog: {
      executeContract: async (request) => { calls.push(request); return []; }
    }
  });

  await adapter.entries.getById("entry_1");
  await adapter.entries.findByNames(["示例公司"]);
  await adapter.entries.searchText("示例", { limit: 5 });

  assert.deepEqual(calls.map(({ name }) => name), [
    "entry.lookup.get", "entry.lookup.find-by-names", "entry.lookup.search"
  ]);
  assert.deepEqual(calls[2].message, { query: "示例", options: { limit: 5 } });
});

test("Entry lookup adapter rejects unavailable Result for existing Feishu fallbacks", async () => {
  const adapter = createEntryLookupContractAdapter({
    applicationModuleCatalog: {
      executeContract: async () => ({ ok: false, error: "unavailable" })
    }
  });

  await assert.rejects(adapter.entries.getById("entry_1"), /unavailable/);
});

test("Entry lookup adapter requires an application module catalog", () => {
  assert.throws(() => createEntryLookupContractAdapter(), /catalog is required/);
});
