"use strict";

function createCompanySimilarityRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  isAdminUser = () => false,
  companySimilarityService,
  usCompanySimilarityService
} = {}) {
  async function handle(req, res, url, { currentUser } = {}) {
    if (url.pathname === "/api/company-similarity/feedback" && req.method === "POST") {
      logApi(req.method, url.pathname);
      if (!isAdminUser(currentUser)) {
        await json(res, { ok: false, error: "需要管理员权限" }, 403);
        return true;
      }
      const payload = await readBodyJson(req);
      const service = selectService(payload.refType);
      if (!service?.recordFeedback) {
        await json(res, { ok: false, error: "相似公司反馈服务未启用" }, 503);
        return true;
      }
      await json(res, await service.recordFeedback({
        ...payload,
        actor: currentUser?.username || "当前用户"
      }));
      return true;
    }
    if (req.method !== "GET" || url.pathname !== "/api/company-similarity") return false;
    logApi(req.method, url.pathname);
    const refType = String(url.searchParams.get("refType") || "wiki_entry").trim();
    const service = selectService(refType);
    if (!service?.findSimilarCompanies) {
      await json(res, { ok: false, error: "相似公司服务未启用", items: [] }, 503);
      return true;
    }
    await json(res, await service.findSimilarCompanies(
      url.searchParams.get("entryId"),
      { limit: url.searchParams.get("limit") || 10 }
    ));
    return true;
  }

  function selectService(refType = "") {
    return String(refType || "").trim() === "us_company"
      ? usCompanySimilarityService
      : companySimilarityService;
  }

  return { handle };
}

module.exports = { createCompanySimilarityRoutes };
