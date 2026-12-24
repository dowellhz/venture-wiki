"use strict";

const { RECOMMENDATION_TYPES } = require("../recommendation/recommendation-runtime.js");

const PUBLIC_RECOMMENDATION_TYPES = new Set([
  RECOMMENDATION_TYPES.COMPANY_RELATED_RESEARCH,
  RECOMMENDATION_TYPES.REPORT_FURTHER_READING,
  RECOMMENDATION_TYPES.FUNDING_BRIEF_RELATED
]);

function createContentRecommendationRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  recommendationService,
  isAdminUser = () => false
} = {}) {
  async function handle(req, res, url, { currentUser } = {}) {
    if (req.method === "GET" && url.pathname === "/api/content-relations/recommendations") {
      logApi(req.method, url.pathname);
      const recommendationType = String(url.searchParams.get("type") || "").trim();
      if (!PUBLIC_RECOMMENDATION_TYPES.has(recommendationType)) {
        await json(res, { ok: false, error: "不支持的内容推荐类型", items: [] }, 400);
        return true;
      }
      if (!recommendationService?.read) {
        await json(res, { ok: false, error: "内容推荐服务未启用", items: [] }, 503);
        return true;
      }
      await json(res, await recommendationService.read({
        recommendationType,
        subjectRefType: url.searchParams.get("refType") || "wiki_entry",
        subjectRefId: url.searchParams.get("refId"),
        limit: url.searchParams.get("limit") || 10
      }));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/content-relations/recommendations/rebuild") {
      logApi(req.method, url.pathname);
      if (!isAdminUser(currentUser || {})) {
        await json(res, { ok: false, error: "需要管理员权限" }, 403);
        return true;
      }
      const payload = await readBodyJson(req);
      if (!PUBLIC_RECOMMENDATION_TYPES.has(payload.recommendationType)) {
        await json(res, { ok: false, error: "不支持的内容推荐类型" }, 400);
        return true;
      }
      if (!recommendationService?.enqueue) {
        await json(res, { ok: false, error: "内容推荐服务未启用" }, 503);
        return true;
      }
      await json(res, await recommendationService.enqueue({
        recommendationType: payload.recommendationType,
        subjectRefType: payload.subjectRefType || "wiki_entry",
        subjectRefId: payload.subjectRefId,
        requestedRevision: payload.requestedRevision || "",
        reason: "admin_rebuild",
        actor: currentUser?.username || "当前用户"
      }));
      return true;
    }
    return false;
  }

  return { handle };
}

module.exports = {
  PUBLIC_RECOMMENDATION_TYPES,
  createContentRecommendationRoutes
};
