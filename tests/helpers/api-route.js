"use strict";

const { createApiRouter } = require("../../routes/api-router.js");
const { json } = require("../../shared/http-utils.js");
const { createMockResponse, parseJsonBody } = require("./http.js");

function createApiRouteTestbed(deps = {}) {
  const calls = [];
  const router = createApiRouter({
    logApi: (method, pathname) => calls.push(`${method} ${pathname}`),
    json,
    authService: { requireAuth: async () => ({ username: "tester" }) },
    ...deps
  });

  async function handle(url, req = {}) {
    const res = createMockResponse();
    const request = {
      method: "GET",
      headers: {},
      ...req
    };
    const handled = await router.handle(request, res, new URL(url, "http://localhost"));
    return {
      handled,
      payload: parseJsonBody(res),
      res
    };
  }

  return {
    calls,
    handle,
    router
  };
}

module.exports = { createApiRouteTestbed };
