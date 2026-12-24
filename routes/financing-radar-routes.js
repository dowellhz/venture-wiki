const { bindHttpRequestCancellation } = require("../shared/http-request-cancellation.js");
const { PERMISSIONS } = require("../auth/permission-service.js");
const { Result } = require("../shared/result.js");
const { createRoutePermissionGuard } = require("./route-permission-guard.js");

function createFinancingRadarRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  financingRadarAdminService: injectedFinancingRadarAdminService = null,
  permissionService
} = {}) {
  const permissionGuard = createRoutePermissionGuard({ permissionService, json });
  const financingRadarAdminService = injectedFinancingRadarAdminService
    || createUnavailableFinancingRadarAdminService();

  async function handle(req, res, url, context = {}) {
    const requiredPermission = financingRadarPermission(req, url);
    if (requiredPermission && await permissionGuard.denyUnless(res, context.currentUser || {}, requiredPermission)) return true;
    if (req.method === "GET" && url.pathname === "/api/financing-radar/status") {
      logApi(req.method, url.pathname);
      await json(res, await financingRadarAdminService.getStatus({
        candidateLimit: url.searchParams.get("candidateLimit") || url.searchParams.get("limit"),
        runLimit: url.searchParams.get("runLimit")
      }));
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/financing-radar/late-artifact") {
      logApi(req.method, url.pathname);
      await json(res, await financingRadarAdminService.getLateArtifact({
        taskId: url.searchParams.get("taskId"),
        requestKey: url.searchParams.get("requestKey")
      }));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/financing-radar/config") {
      logApi(req.method, url.pathname);
      await json(res, await financingRadarAdminService.saveConfig(await readBodyJson(req)));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/financing-radar/action") {
      logApi(req.method, url.pathname);
      const lifetime = bindHttpRequestCancellation(req, res, context.signal);
      try {
        const result = await financingRadarAdminService.runAction(await readBodyJson(req), {
          signal: lifetime.signal, actor: context.currentUser?.username || context.currentUser?.id || ""
        });
        if (!res.destroyed && !res.writableEnded) await json(res, result);
      } finally { lifetime.dispose(); }
      return true;
    }
    return false;
  }

  return { handle, financingRadarAdminService };
}

function createUnavailableFinancingRadarAdminService() {
  const unavailable = () => Result.fail("Financing Radar 条件更新接口不可用", {
    unavailable: true,
    retryable: true
  });
  return {
    getStatus: unavailable,
    getLateArtifact: unavailable,
    saveConfig: unavailable,
    runAction: unavailable
  };
}

function financingRadarPermission(req = {}, url = {}) {
  if (req.method === "GET" && url.pathname === "/api/financing-radar/status") return PERMISSIONS.RADAR_READ;
  if (req.method === "GET" && url.pathname === "/api/financing-radar/late-artifact") return PERMISSIONS.RADAR_MANAGE;
  if (req.method === "POST" && ["/api/financing-radar/config", "/api/financing-radar/action"].includes(url.pathname)) {
    return PERMISSIONS.RADAR_MANAGE;
  }
  return "";
}

module.exports = { createFinancingRadarRoutes, financingRadarPermission };
