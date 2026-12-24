"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createPermissionService } = require("../auth/permission-service.js");
const { createGovernanceRouteGroup } = require("../routes/api-governance-route-group.js");

test("governance route group composes the four permission-sensitive route domains", () => {
  const routes = createGovernanceRouteGroup({
    json: async () => {},
    permissionService: createPermissionService()
  });

  assert.deepEqual(Object.keys(routes).sort(), [
    "financingRadarRoutes",
    "runtimeConfigRoutes",
    "tokenUsageRoutes",
    "wikiLintRoutes"
  ]);
  assert.equal(Object.values(routes).every((route) => typeof route.handle === "function"), true);
});
