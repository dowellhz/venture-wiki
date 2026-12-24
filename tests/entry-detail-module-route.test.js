"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createEntryReadRoutes } = require("../routes/entry-read-routes.js");

test("entry detail route prefers the versioned Entry query port", async () => {
  const calls = [];
  let response = null;
  const routes = createEntryReadRoutes({
    json: async (_res, payload) => { response = payload; },
    readState: async () => ({ entries: [], sources: [] }),
    readEntryDetail: async (message) => {
      calls.push(message);
      return { ok: true, entry: { id: message.entryId }, sources: [] };
    },
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async () => { throw new Error("concrete store must not be called"); },
      readSourcesByIds: async () => []
    }
  });

  await routes.handle(
    { method: "GET" }, {},
    new URL("http://localhost/api/entries/detail?entryId=entry_1")
  );

  assert.deepEqual(calls, [{ entryId: "entry_1" }]);
  assert.equal(response.entry.id, "entry_1");
});
