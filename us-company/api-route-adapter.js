"use strict";

const { createUsCompanyRoutes } = require("./routes.js");
const { US_COMPANY_MODULE_CAPABILITIES } = require("./module.js");

function createUsCompanyApiRouteGroup(context = {}) {
  if (context.disabledApiRouteIds?.includes("us-company.protected")) {
    return { handle: async () => false };
  }
  return createUsCompanyRoutes({
    ...context,
    crawlerService: context.usCompanyRadarCrawlerService || context.crawlerService,
    profileRefreshSearchPort: context.usCompanyProfileRefreshSearchPort || null,
    usCompanyRadarAdminService: readOptionalCapability(
      context.applicationModuleCatalog,
      US_COMPANY_MODULE_CAPABILITIES.ADMIN
    ),
    onBeforeHandle: context.onBeforeUsCompanyRadarHandle,
    onConfigSaved: context.onUsCompanyRadarConfigSaved
  });
}

function readOptionalCapability(catalog, capability) {
  if (typeof catalog?.getCapability !== "function") return null;
  try {
    return catalog.getCapability(capability);
  } catch {
    return null;
  }
}

module.exports = { createUsCompanyApiRouteGroup };
