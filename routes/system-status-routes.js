const { readSystemStatus: buildSystemStatus } = require("../operations/system-status-reader.js");

function createSystemStatusRoutes({ json, logApi, readSystemStatus = buildSystemStatus }) {
  async function handle(req, res, url) {
    if (req.method !== "GET" || url.pathname !== "/api/system-status") return false;
    logApi(req.method, url.pathname);
    return json(res, await readSystemStatus());
  }

  return { handle };
}

module.exports = { createSystemStatusRoutes, buildSystemStatus };
