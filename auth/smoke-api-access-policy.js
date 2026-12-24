"use strict";

const { Result } = require("../shared/result.js");

const SMOKE_WRITE_ROUTES = Object.freeze(new Set([
  "POST /api/ask",
  "POST /api/search",
  "POST /api/entries/create",
  "POST /api/entries/update",
  "POST /api/entries/delete"
]));

function createSmokeApiAccessPolicy() {
  function authorize({ user = {}, method = "GET", pathname = "" } = {}) {
    if (String(user.role || "").trim().toLowerCase() !== "smoke") {
      return Result.ok({ scope: "authenticated" });
    }
    const normalizedMethod = String(method || "GET").trim().toUpperCase();
    if (["GET", "HEAD", "OPTIONS"].includes(normalizedMethod)) {
      return Result.ok({ scope: "smoke_read" });
    }
    const routeKey = `${normalizedMethod} ${String(pathname || "").trim()}`;
    if (SMOKE_WRITE_ROUTES.has(routeKey)) {
      return Result.ok({ scope: "smoke_allowlist" });
    }
    return Result.fail("Smoke 账号无权调用该写接口", {
      status: 403,
      code: "SMOKE_WRITE_ROUTE_DENIED"
    });
  }

  return { authorize };
}

module.exports = {
  SMOKE_WRITE_ROUTES,
  createSmokeApiAccessPolicy
};
