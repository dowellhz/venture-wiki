"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createApiRouteContributionRegistry
} = require("../routes/api-route-contribution-registry.js");
const { _test: apiRouterTest } = require("../routes/api-router.js");

test("API route contributions dispatch by phase and stable order", async () => {
  const calls = [];
  const registry = createApiRouteContributionRegistry();
  registry.registerAll([
    { id: "late", phase: "protected", order: 20, handle: async () => calls.push("late") && true },
    { id: "public", phase: "public", order: 0, handle: async () => calls.push("public") && false },
    { id: "early", phase: "protected", order: 10, handle: async () => calls.push("early") && false }
  ]);

  assert.equal(await registry.dispatch("public"), false);
  assert.equal(await registry.dispatch("protected"), true);
  assert.deepEqual(calls, ["public", "early", "late"]);
});

test("API route contributions reject duplicate ids and invalid phases", () => {
  const registry = createApiRouteContributionRegistry();
  registry.register({ id: "entry", phase: "protected", handle: async () => false });

  assert.throws(
    () => registry.register({ id: "entry", phase: "protected", handle: async () => false }),
    /already registered/
  );
  assert.throws(
    () => registry.register({ id: "unknown", phase: "unknown", handle: async () => false }),
    /unsupported phase/
  );
});

test("API route contributions support pre-auth and token-gated internal phases", async () => {
  const calls = [];
  const registry = createApiRouteContributionRegistry();
  registry.registerAll([
    { id: "self-auth", phase: "pre-auth", handle: async () => calls.push("pre-auth") && false },
    { id: "worker", phase: "internal", handle: async () => calls.push("internal") && true }
  ]);

  assert.equal(await registry.dispatch("pre-auth"), false);
  assert.equal(await registry.dispatch("internal"), true);
  assert.deepEqual(calls, ["pre-auth", "internal"]);
});

test("API router reads route contributions from application modules", () => {
  const explicit = { id: "explicit", phase: "public", handle: async () => false };
  const moduleRoute = { id: "module", phase: "protected", handle: async () => false };
  const contributions = apiRouterTest.resolveModuleRouteContributions({
    apiRouteContributions: [explicit],
    applicationModuleCatalog: {
      listContributions: (kind) => kind === "api-routes"
        ? [{ module: "sample", value: moduleRoute }]
        : []
    }
  });
  assert.deepEqual(contributions, [explicit, moduleRoute]);
});
