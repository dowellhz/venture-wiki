"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntryPresentationContractAdapter
} = require("../server/server-entry-presentation-contract-adapter.js");

test("entry presentation adapter maps workflow methods to Content Generation contracts", async () => {
  const calls = [];
  const adapter = createEntryPresentationContractAdapter({
    applicationModuleCatalog: {
      executeContract: async (request) => { calls.push(request); return { ok: true }; }
    }
  });

  await adapter.ensurePresentation("entry_1", { force: true });
  await adapter.invalidateEntry("entry_1", "entry_deleted");
  await adapter.readPresentationStatus("entry_1");
  await adapter.readPresentationDownload("entry_1");

  assert.deepEqual(calls.map(({ kind, name }) => ({ kind, name })), [
    { kind: "command", name: "content-generation.entry-presentation.ensure" },
    { kind: "command", name: "content-generation.entry-presentation.invalidate" },
    { kind: "query", name: "content-generation.entry-presentation.status" },
    { kind: "query", name: "content-generation.entry-presentation.download" }
  ]);
  assert.deepEqual(calls[0].message, { entryId: "entry_1", options: { force: true } });
  assert.deepEqual(calls[1].message, { entryId: "entry_1", reason: "entry_deleted" });
  assert.equal(calls.every((call) => call.version === 1), true);
});

test("entry presentation adapter requires an application module catalog", () => {
  assert.throws(() => createEntryPresentationContractAdapter(), /catalog is required/);
});
