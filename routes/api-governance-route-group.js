"use strict";

const { createFinancingRadarRoutes } = require("./financing-radar-routes.js");
const { createRuntimeConfigRoutes } = require("./runtime-config-routes.js");
const { createTokenUsageRoutes } = require("./token-usage-routes.js");
const { createWikiLintRoutes } = require("./wiki-lint-routes.js");

function createGovernanceRouteGroup(context = {}) {
  const {
    json,
    logApi,
    readBodyJson,
    permissionService,
    tokenUsageService,
    runtimeConfigQueryService,
    runtimeConfigCommandService,
    isAdminUser,
    wikiLintService,
    financingRadarAdminService,
    enqueuePersistedJob,
    readClientStateForResponse
  } = context;
  return {
    financingRadarRoutes: createFinancingRadarRoutes({
      json,
      logApi,
      readBodyJson,
      permissionService,
      financingRadarAdminService
    }),
    runtimeConfigRoutes: createRuntimeConfigRoutes({
      json,
      logApi,
      readBodyJson,
      runtimeConfigQueryService,
      runtimeConfigCommandService,
      permissionService
    }),
    tokenUsageRoutes: createTokenUsageRoutes({
      json,
      logApi,
      tokenUsageService,
      isAdminUser
    }),
    wikiLintRoutes: createWikiLintRoutes({
      json,
      logApi,
      readBodyJson,
      wikiLintService,
      enqueuePersistedJob,
      readClientStateForResponse,
      permissionService
    })
  };
}

module.exports = { createGovernanceRouteGroup };
