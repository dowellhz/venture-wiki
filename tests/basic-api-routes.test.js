"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createBasicApiRoutes, sanitizeClientLog } = require("../routes/basic-api-routes.js");

test("public client telemetry discards free text credentials and URL query fragments", () => {
  assert.deepEqual(sanitizeClientLog({ event: "error", detail: {
    source: "https://user:secret@example.com/app.js?token=secret#secret",
    message: "Authorization: Bearer secret", detail: { password: "secret" }, line: 3
  } }), { event: "error", detail: { source: "/app.js", line: 3 } });
  assert.equal(sanitizeClientLog({ event: "attacker-controlled-message" }), null);
  assert.equal(sanitizeClientLog(null), null);
});

test("public client telemetry has a bounded per-process log budget that resets", async () => {
  let time = 0;
  let logs = 0;
  let status;
  const routes = createBasicApiRoutes({
    readBodyJson: async () => ({ event: "app-start", detail: { href: "https://example.com/" } }),
    clientLog: { info: () => { logs += 1; } }, nowMs: () => time,
    json: (_res, _payload, code = 200) => { status = code; return true; }
  });
  const req = { method: "POST" };
  const url = new URL("http://localhost/api/client-log");
  for (let index = 0; index < 61; index += 1) await routes.handlePublic(req, {}, url);
  assert.equal(logs, 60);
  assert.equal(status, 429);
  time = 60000;
  await routes.handlePublic(req, {}, url);
  assert.equal(status, 200);
  assert.equal(logs, 61);
});

test("public liveness omits internal diagnostics which are available only from protected handler", async () => {
  let payload;
  let inspected = 0;
  const routes = createBasicApiRoutes({
    stateFile: "/private/state.json", deploymentInfo: { commit: "abc", ref: "main", releasePath: "/private/release" },
    serviceHealth: () => { inspected += 1; return { internal: "details" }; },
    json: (_res, value) => { payload = value; return true; }
  });
  await routes.handlePublic({ method: "GET" }, {}, new URL("http://localhost/api/health"));
  assert.equal(inspected, 0);
  assert.equal(payload.stateFile, undefined);
  assert.deepEqual(payload.deployment, { commit: "abc", ref: "main" });
  assert.equal(payload.runtimeUnit.name, "wiki-api");
  assert.equal(payload.runtimeUnit.contractVersion, "1");
  assert.deepEqual(payload.runtimeUnit.healthChecks, ["postgres"]);
  const url = new URL("http://localhost/api/health/details");
  assert.equal(await routes.handlePublic({ method: "GET" }, {}, url), false);
  await routes.handleProtected({ method: "GET" }, {}, url);
  assert.equal(payload.stateFile, "/private/state.json");
  assert.equal(payload.kind, "diagnostics");
});
