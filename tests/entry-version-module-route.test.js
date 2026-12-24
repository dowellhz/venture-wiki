"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createEntryVersionRoutes } = require("../routes/entry-version-routes.js");

test("entry version routes prefer versioned Entry contracts", async () => {
  const calls = [];
  const responses = [];
  const unavailable = async () => { throw new Error("concrete version service must not be called"); };
  const routes = createEntryVersionRoutes({
    json: async (_res, payload, status) => { responses.push([payload, status]); },
    logApi: () => {},
    readBodyJson: async (req) => req.body,
    isAdminUser: () => true,
    entryMutationAuthorization: {
      authorizeUpdate: async () => ({ ok: true, actor: "admin" }),
      authorizeCreate: async () => ({ ok: true, actor: "admin" })
    },
    entryVersionApiService: {
      updateEntry: unavailable,
      createEntry: unavailable,
      listEntryVersions: unavailable,
      getEntryVersion: unavailable,
      compareEntryVersion: unavailable,
      restoreEntryVersion: unavailable,
      restoreEntryVersionField: unavailable
    },
    executeEntryCommand: async (name, message) => {
      calls.push(["command", name, message]);
      return { ok: true };
    },
    executeEntryQuery: async (name, message) => {
      calls.push(["query", name, message]);
      return { ok: true };
    }
  });

  await routes.handle({ method: "POST", body: { entryId: "entry_1", patch: {} } }, {},
    new URL("http://localhost/api/entries/update"), { currentUser: {} });
  await routes.handle({ method: "POST", body: { entry: { id: "entry_2" } } }, {},
    new URL("http://localhost/api/entries/create"), { currentUser: {} });
  await routes.handle({ method: "GET" }, {},
    new URL("http://localhost/api/entries/versions?entryId=entry_1&limit=10&offset=2"), { currentUser: {} });
  await routes.handle({ method: "GET" }, {},
    new URL("http://localhost/api/entries/version?versionId=version_1"), { currentUser: {} });
  await routes.handle({ method: "GET" }, {},
    new URL("http://localhost/api/entries/versions/compare?versionId=version_1"), { currentUser: {} });
  await routes.handle({ method: "POST", body: { versionId: "version_1" } }, {},
    new URL("http://localhost/api/entries/versions/restore"), { currentUser: {} });
  await routes.handle({ method: "POST", body: { versionId: "version_1", field: "summary" } }, {},
    new URL("http://localhost/api/entries/versions/restore-field"), { currentUser: {} });

  assert.deepEqual(calls.map(([, name]) => name), [
    "entry.update",
    "entry.create",
    "entry.version.list",
    "entry.version.get",
    "entry.version.compare",
    "entry.version.restore",
    "entry.version.restore-field"
  ]);
  assert.equal(calls[0][2].actor, "admin");
  assert.equal(calls[1][2].actor, "admin");
  assert.deepEqual(calls[2][2], { entryId: "entry_1", limit: "10", offset: "2" });
  assert.equal(responses.length, 7);
});
