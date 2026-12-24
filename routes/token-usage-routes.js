const { Result } = require("../shared/result.js");

function createTokenUsageRoutes({
  json,
  logApi = () => {},
  tokenUsageService = null,
  isAdminUser = () => false
} = {}) {
  const service = tokenUsageService || Object.freeze({
    getSummary: async () => Result.fail("Token usage capability unavailable", {
      unavailable: true,
      retryable: true
    })
  });
  async function handle(req, res, url, { currentUser } = {}) {
    if (req.method !== "GET" || url.pathname !== "/api/token-usage") return false;
    logApi(req.method, url.pathname);
    if (!isAdminUser(currentUser)) return json(res, { ok: false, error: "forbidden" }, 403);
    return json(res, await service.getSummary({ days: url.searchParams.get("days") }));
  }

  return { handle };
}

module.exports = { createTokenUsageRoutes };
