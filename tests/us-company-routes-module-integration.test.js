"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createApiRouter } = require("../routes/api-router.js");
const { composeApplicationModules } = require("../core/application-composition.js");
const {
  US_COMPANY_MODULE_CAPABILITIES,
  createUsCompanyModule
} = require("../us-company/module.js");
const { createMockResponse } = require("./helpers/http.js");

test("US company API routes reuse the admin capability from the application module", async () => {
  let statusReads = 0;
  const moduleAdmin = {
    getStatus: async () => {
      statusReads += 1;
      return { ok: true, source: "application-module", candidates: [] };
    },
    runAction: async () => ({ ok: false })
  };
  const capability = US_COMPANY_MODULE_CAPABILITIES;
  const applicationModuleCatalog = await composeApplicationModules({
    capabilities: {
      [capability.STATE]: { read: async () => ({}), write: async () => {} },
      [capability.DISCOVERY]: {},
      [capability.ENRICHMENT]: {}
    },
    modules: [createUsCompanyModule({ createAdminService: () => moduleAdmin })]
  });
  const router = createApiRouter({
    json: (res, payload) => res.end(JSON.stringify(payload)),
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readState: async () => ({}),
    writeState: async () => {},
    appendAuditEvent: async () => {},
    applicationModuleCatalog
  });
  const response = createMockResponse();

  await router.handle(
    { method: "GET", headers: {} },
    response,
    new URL("http://localhost/api/us-company/radar/status")
  );

  assert.equal(statusReads, 1);
  assert.equal(JSON.parse(response.body).source, "application-module");
});
