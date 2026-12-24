"use strict";

const { createApiRouter } = require("../../routes/api-router.js");
const { createFinancingRadarAdminService } = require("../../radar-company/admin-service.js");
const { createStateUpdateService } = require("../../storage/state/state-update-service.js");
const { createMockResponse } = require("./http.js");

function createFinancingRadarRouter(overrides = {}) {
  const deps = {
    readState: async () => {
      throw new Error("readState should not be called");
    },
    appendAuditEvent: async () => {},
    getEditableRuntimeConfig: () => ({ financingRadar: { enabled: "1" } }),
    getRuntimeCrawlerConfig: () => ({}),
    ...overrides
  };
  const financingRadarAdminService = overrides.financingRadarAdminService
    || createFinancingRadarAdminService({
      rootDir: deps.rootDir,
      readState: deps.readState,
      stateUpdateService: createStateUpdateService({
        readState: deps.readState,
        writeState: deps.writeState,
        appendAuditEvent: deps.appendAuditEvent
      }),
      postgresWikiStore: deps.postgresWikiStore,
      getEditableRuntimeConfig: deps.getEditableRuntimeConfig,
      getModelConfig: deps.getModelConfig,
      getRuntimeCrawlerConfig: deps.getRuntimeCrawlerConfig,
      updateRuntimeEnvConfig: deps.updateRuntimeEnvConfig,
      appendAuditEvent: deps.appendAuditEvent,
      crawlerService: deps.crawlerService
    });
  return createApiRouter({
    logApi: () => {},
    json: writeJson,
    authService: { requireAuth: async () => ({ username: "admin", role: "admin" }) },
    ...deps,
    financingRadarAdminService
  });
}

async function handleFinancingRadarStatus(router, path = "/api/financing-radar/status") {
  const res = createMockResponse();
  await router.handle({ method: "GET", headers: {} }, res, new URL(`http://localhost${path}`));
  return { res, payload: JSON.parse(res.body) };
}

async function handleFinancingRadarAction(router, body = null) {
  const res = createMockResponse();
  await router.handle({ method: "POST", headers: {}, body }, res, new URL("http://localhost/api/financing-radar/action"));
  return { res, payload: JSON.parse(res.body) };
}

function writeJson(res, payload, status = 200) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
}

module.exports = {
  createFinancingRadarRouter,
  handleFinancingRadarAction,
  handleFinancingRadarStatus
};
