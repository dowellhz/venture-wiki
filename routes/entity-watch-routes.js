"use strict";

function createEntityWatchRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  entityWatchService
} = {}) {
  async function handle(req, res, url, { currentUser = {} } = {}) {
    if (!url.pathname.startsWith("/api/entity-watches")) return false;
    const actor = String(currentUser.username || currentUser.id || "").trim();
    logApi(req.method, url.pathname);
    if (!actor) {
      await json(res, { ok: false, error: "需要登录" }, 401);
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/entity-watches") {
      await json(res, await entityWatchService.list(actor));
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/entity-watches/feed") {
      await json(res, await entityWatchService.readFeed(actor, {
        limit: url.searchParams.get("limit")
      }));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/entity-watches/subscribe") {
      await json(res, await entityWatchService.subscribe({
        ...(await readBodyJson(req)),
        actor
      }));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/entity-watches/unsubscribe") {
      await json(res, await entityWatchService.unsubscribe({
        ...(await readBodyJson(req)),
        actor
      }));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/entity-watches/seen") {
      await json(res, await entityWatchService.markSeen({
        ...(await readBodyJson(req)),
        actor
      }));
      return true;
    }
    return false;
  }

  return { handle };
}

module.exports = { createEntityWatchRoutes };
