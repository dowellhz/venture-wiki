"use strict";

const { isDirectLoopbackRequest } = require("../shared/http-request-origin.js");

function createOdrSearchRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  odrSearchService = null,
  internalApiToken = ""
} = {}) {
  async function handle(req, res, url) {
    if (req.method === "POST" && url.pathname === "/api/odr/search") {
      logApi(req.method, url.pathname);
      if (!isOdrSearchRequestAllowed(req, internalApiToken)) return json(res, { ok: false, error: "forbidden" }, 403);
      if (!odrSearchService?.search) return json(res, { ok: false, error: "ODR 搜索服务未启用" }, 503);
      const result = await odrSearchService.search(await readBodyJson(req));
      return json(res, result, result.ok === false ? 400 : 200);
    }
    return false;
  }

  return { handle };
}

function isOdrSearchRequestAllowed(req, internalApiToken = "") {
  if (isDirectLoopbackRequest(req)) return true;
  const expected = String(internalApiToken || "").trim();
  if (!expected) return false;
  const headerToken = String(req?.headers?.["x-internal-worker-token"] || "").trim();
  const bearerToken = String(req?.headers?.authorization || "").replace(/^Bearer\s+/i, "").trim();
  return headerToken === expected || bearerToken === expected;
}

module.exports = {
  createOdrSearchRoutes,
  isOdrSearchRequestAllowed
};
