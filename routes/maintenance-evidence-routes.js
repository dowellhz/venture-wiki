"use strict";

function createMaintenanceEvidenceRoutes({ json, logApi, service } = {}) {
  async function handle(req, res, url) {
    if (req.method !== "GET" || url.pathname !== "/api/maintenance/evidence") return false;
    logApi(req.method, url.pathname);
    if (typeof service?.listEvidence !== "function") {
      await json(res, { ok: false, error: "维护证据查询服务不可用", unavailable: true }, 503);
      return true;
    }
    const result = await service.listEvidence({
      entryId: url.searchParams.get("entryId") || "",
      limit: url.searchParams.get("limit") || 100
    });
    await json(res, result, result?.ok === false ? 503 : 200);
    return true;
  }

  return { handle };
}

module.exports = {
  createMaintenanceEvidenceRoutes
};
