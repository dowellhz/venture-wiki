const { PERMISSIONS } = require("../auth/permission-service.js");
const { Result } = require("../shared/result.js");
const { createRoutePermissionGuard } = require("./route-permission-guard.js");
function createRuntimeConfigRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  runtimeConfigQueryService = null,
  runtimeConfigCommandService = null,
  permissionService
} = {}) {
  const permissionGuard = createRoutePermissionGuard({ permissionService, json });
  const queryService = runtimeConfigQueryService || createUnavailableRuntimeConfigQueryService();
  const commandService = runtimeConfigCommandService || createUnavailableRuntimeConfigCommandService();

  async function handle(req, res, url, context = {}) {
    const currentUser = context.currentUser || {};
    const requiredPermission = runtimeConfigPermission(req, url);
    if (requiredPermission && await permissionGuard.denyUnless(res, currentUser, requiredPermission)) return true;
    if (req.method === "GET" && url.pathname === "/api/model-config") {
      logApi(req.method, url.pathname);
      await json(res, await queryService.readModelConfig());
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/runtime-config") {
      logApi(req.method, url.pathname);
      await json(res, await queryService.readRuntimeConfig());
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/runtime-config/consistency") {
      logApi(req.method, url.pathname);
      await json(res, await queryService.readConsistency());
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/runtime-config") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      await json(res, await commandService.updateConfig({
        payload,
        actor: currentUser.username || ""
      }));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/model-test") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      await json(res, await commandService.testModel({ role: payload.role }));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/web-search-test") {
      logApi(req.method, url.pathname);
      await json(res, await commandService.testWebSearch());
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/chromium-search-test") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      await json(res, await commandService.testChromiumSearch({ query: payload.query }));
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/chromium-search-status") {
      logApi(req.method, url.pathname);
      await json(res, await commandService.readChromiumSearchStatus());
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/chromium-search-engine-probe") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      await json(res, await commandService.probeChromiumSearch({
        engine: payload.engine,
        query: payload.query,
        actor: payload.actor || currentUser.username || "前端配置"
      }));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/open-deep-research-test") {
      logApi(req.method, url.pathname);
      await json(res, await commandService.testOpenDeepResearch());
      return true;
    }
    return false;
  }

  return { handle };
}

function createUnavailableRuntimeConfigQueryService() {
  const unavailable = unavailableRuntimeConfigCapability;
  return Object.freeze({
    readModelConfig: unavailable,
    readRuntimeConfig: unavailable,
    readConsistency: unavailable
  });
}

function createUnavailableRuntimeConfigCommandService() {
  const unavailable = unavailableRuntimeConfigCapability;
  return Object.freeze({
    updateConfig: unavailable,
    testModel: unavailable,
    testWebSearch: unavailable,
    testChromiumSearch: unavailable,
    readChromiumSearchStatus: unavailable,
    probeChromiumSearch: unavailable,
    testOpenDeepResearch: unavailable
  });
}

async function unavailableRuntimeConfigCapability() {
  return Result.fail("Runtime config capability unavailable", {
    unavailable: true,
    retryable: true
  });
}

function runtimeConfigPermission(req = {}, url = {}) {
  const pathname = String(url.pathname || "");
  const readRoutes = new Set([
    "/api/model-config",
    "/api/runtime-config",
    "/api/runtime-config/consistency",
    "/api/chromium-search-status"
  ]);
  const manageRoutes = new Set([
    "/api/runtime-config",
    "/api/model-test",
    "/api/web-search-test",
    "/api/chromium-search-test",
    "/api/chromium-search-engine-probe",
    "/api/open-deep-research-test"
  ]);
  if (req.method === "GET" && readRoutes.has(pathname)) return PERMISSIONS.CONFIG_READ;
  if (req.method === "POST" && manageRoutes.has(pathname)) return PERMISSIONS.CONFIG_MANAGE;
  return "";
}

module.exports = { createRuntimeConfigRoutes, runtimeConfigPermission };
