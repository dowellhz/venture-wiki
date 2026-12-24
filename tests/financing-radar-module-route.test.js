"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createFinancingRadarRoutes } = require("../routes/financing-radar-routes.js");

test("financing radar routes use the injected Automation module service", async () => {
  const calls = [];
  const responses = [];
  const routes = createFinancingRadarRoutes({
    json: async (_res, payload) => { responses.push(payload); },
    readBodyJson: async () => ({ action: "scan" }),
    financingRadarAdminService: {
      getStatus: async (message) => { calls.push(["status", message]); return { ok: true }; },
      saveConfig: async (message) => { calls.push(["configure", message]); return { ok: true }; },
      runAction: async (message) => { calls.push(["action", message]); return { ok: true }; }
    },
    permissionService: { hasPermission: () => true }
  });

  await routes.handle(
    { method: "GET" }, {},
    new URL("http://localhost/api/financing-radar/status?candidateLimit=5"),
    { currentUser: {} }
  );
  await routes.handle(
    { method: "POST" }, {},
    new URL("http://localhost/api/financing-radar/config"),
    { currentUser: {} }
  );
  await routes.handle(
    { method: "POST" }, {},
    new URL("http://localhost/api/financing-radar/action"),
    { currentUser: {} }
  );

  assert.deepEqual(calls, [
    ["status", { candidateLimit: "5", runLimit: null }],
    ["configure", { action: "scan" }],
    ["action", { action: "scan" }]
  ]);
  assert.equal(responses.length, 3);
});
