"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createSystemStatusRoutes } = require("../routes/system-status-routes.js");

test("system status route delegates to the Control Plane query port", async () => {
  let reads = 0;
  let response = null;
  const routes = createSystemStatusRoutes({
    json: async (_res, payload) => { response = payload; },
    logApi: () => {},
    readSystemStatus: async () => {
      reads += 1;
      return { ok: true, process: { pid: 7 } };
    }
  });

  await routes.handle(
    { method: "GET" },
    {},
    new URL("http://localhost/api/system-status")
  );

  assert.equal(reads, 1);
  assert.deepEqual(response, { ok: true, process: { pid: 7 } });
});
