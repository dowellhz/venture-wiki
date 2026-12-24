function createPersonDuplicateReviewRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  resolvePersonDuplicateReview
} = {}) {
  async function handle(req, res, url, { currentUser = {} } = {}) {
    if (req.method === "POST" && url.pathname === "/api/person-duplicate-reviews/merge") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      return json(res, await resolvePersonDuplicateReview({
        reviewId: payload.reviewId,
        action: "merge",
        actor: currentUser.username || "当前用户"
      }));
    }
    if (req.method === "POST" && url.pathname === "/api/person-duplicate-reviews/keep-separate") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      return json(res, await resolvePersonDuplicateReview({
        reviewId: payload.reviewId,
        action: "keep_separate",
        actor: currentUser.username || "当前用户"
      }));
    }
    return false;
  }

  return { handle };
}

module.exports = { createPersonDuplicateReviewRoutes };
