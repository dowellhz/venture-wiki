"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createPermissionService } = require("../auth/permission-service.js");
const {
  allowedOperationSources,
  createOperationRoutes,
  readOperationCommand,
  readOperationId
} = require("../routes/operation-routes.js");

test("operation routes filter sources before invoking projection service", async () => {
  const calls = [];
  let response;
  const routes = createOperationRoutes({
    json: async (_res, payload, status = 200) => {
      response = { payload, status };
    },
    operationRunService: {
      async listRuns(options) {
        calls.push(options);
        return { ok: true, runs: [] };
      }
    },
    permissionService: createPermissionService(),
    isAdminUser: () => false
  });

  const handled = await routes.handle(
    { method: "GET" },
    {},
    new URL("http://localhost/api/operations?sources=job,content_relation&limit=25"),
    { currentUser: { username: "reader", role: "user" } }
  );

  assert.equal(handled, true);
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [{
    sources: ["job"],
    limit: "25",
    state: null,
    outcome: null,
    allowCommands: false
  }]);
});

test("operation detail cannot bypass source permission", async () => {
  let called = false;
  let response;
  const routes = createOperationRoutes({
    json: async (_res, payload, status = 200) => {
      response = { payload, status };
    },
    operationRunService: {
      async getRun() {
        called = true;
        return { ok: true };
      }
    },
    permissionService: createPermissionService(),
    isAdminUser: () => false
  });

  const handled = await routes.handle(
    { method: "GET" },
    {},
    new URL("http://localhost/api/operations/content_relation%3Acrt_1"),
    { currentUser: { username: "reader", role: "user" } }
  );

  assert.equal(handled, true);
  assert.equal(response.status, 404);
  assert.equal(called, false);
});

test("operation source permissions retain domain read boundaries", () => {
  const permissionService = createPermissionService();
  assert.deepEqual(allowedOperationSources({
    user: { username: "reader", role: "user" },
    permissionService,
    isAdminUser: () => false
  }), ["job", "wiki_lint", "financing_radar", "us_company_radar"]);
  assert.deepEqual(allowedOperationSources({
    user: { username: "admin", role: "admin" },
    permissionService,
    isAdminUser: () => true
  }), [
    "job",
    "wiki_lint",
    "financing_radar",
    "us_company_radar",
    "batch_ingest",
    "content_relation"
  ]);
});

test("operation id reader safely decodes a single path segment", () => {
  assert.equal(readOperationId("/api/operations/job%3Ajob_1"), "job:job_1");
  assert.equal(readOperationId("/api/operations/job/job_1"), "");
  assert.equal(readOperationId("/api/operations/job%3Ajob%2F1"), "");
  assert.equal(readOperationId("/api/operations/%E0%A4%A"), "");
});

test("operation cancel command is admin-only and uses authenticated actor", async () => {
  const calls = [];
  const responses = [];
  const routes = createOperationRoutes({
    json: async (_res, payload, status = 200) => {
      responses.push({ payload, status });
    },
    operationRunService: {},
    operationRunCommandService: {
      async cancelRun(id, context) {
        calls.push({ id, context });
        return { ok: true, state: "cancel_requested" };
      }
    },
    permissionService: createPermissionService(),
    isAdminUser: (user) => user.role === "admin"
  });
  const url = new URL("http://localhost/api/operations/job%3Ajob_1/cancel");

  assert.equal(await routes.handle(
    { method: "POST" },
    {},
    url,
    { currentUser: { username: "reader", role: "user" } }
  ), true);
  assert.equal(responses[0].status, 403);
  assert.deepEqual(calls, []);

  assert.equal(await routes.handle(
    { method: "POST" },
    {},
    url,
    { currentUser: { username: "root", role: "admin" } }
  ), true);
  assert.equal(responses[1].status, 200);
  assert.deepEqual(calls, [{
    id: "job:job_1",
    context: { actor: "root" }
  }]);
});

test("operation command reader accepts only one encoded run id", () => {
  assert.deepEqual(readOperationCommand("/api/operations/job%3Ajob_1/cancel"), {
    id: "job:job_1",
    action: "cancel"
  });
  assert.equal(readOperationCommand("/api/operations/job/job_1/cancel"), null);
  assert.equal(readOperationCommand("/api/operations/job%3Ajob%2F1/cancel"), null);
  assert.equal(readOperationCommand("/api/operations/job%3Ajob_1/retry"), null);
});
