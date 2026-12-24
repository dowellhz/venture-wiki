"use strict";

function createReviewInboxRoutes({
  json,
  logApi = () => {},
  reviewInboxService,
  isAdminUser = () => false
} = {}) {
  async function handle(req, res, url, { currentUser } = {}) {
    if (req.method !== "GET" || url.pathname !== "/api/review-inbox") return false;
    logApi(req.method, url.pathname);
    if (!isAdminUser(currentUser)) {
      await json(res, { ok: false, error: "需要管理员权限", items: [] }, 403);
      return true;
    }
    if (!reviewInboxService?.query) {
      await json(res, { ok: false, error: "待办服务未启用", items: [] }, 503);
      return true;
    }
    await json(res, await reviewInboxService.query({
      kinds: url.searchParams.get("kinds") || url.searchParams.get("kind") || "",
      severity: url.searchParams.get("severity") || "",
      query: url.searchParams.get("query") || "",
      limit: url.searchParams.get("limit") || "",
      offset: url.searchParams.get("offset") || ""
    }));
    return true;
  }

  return { handle };
}

module.exports = { createReviewInboxRoutes };
