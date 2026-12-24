const test = require("node:test");
const assert = require("node:assert/strict");

const adminHydrationApi = require("../frontend/app-admin-hydration-controller.js");

function createController(overrides = {}) {
  const calls = [];
  const controller = adminHydrationApi.create({
    apiBase: "http://127.0.0.1:1234",
    apiClient: {},
    stateClient: {
      hydrateRuntimeConfig: async () => {
        calls.push(["hydrateRuntimeConfig"]);
        return { model: { provider: "openai" } };
      },
      hydrateModelConfig: async () => {
        calls.push(["hydrateModelConfig"]);
        return { provider: "fallback" };
      },
      hydrateWikiLintStatus: async () => {
        calls.push(["hydrateWikiLintStatus"]);
        return { ok: true };
      }
    },
    adminViewModel: {
      setRuntimeConfig: (config) => calls.push(["setRuntimeConfig", config]),
      setModelConfig: (config) => calls.push(["setModelConfig", config]),
      shouldHydrateWikiLintStatus: (context) => {
        calls.push(["shouldHydrateWikiLintStatus", context]);
        return true;
      },
      beginWikiLintStatusHydration: () => calls.push(["beginWikiLintStatusHydration"]),
      applyWikiLintStatus: (payload) => calls.push(["applyWikiLintStatus", payload]),
      failWikiLintStatusHydration: () => calls.push(["failWikiLintStatusHydration"])
    },
    getCurrentView: () => "admin",
    renderAdmin: () => calls.push(["renderAdmin"]),
    logger: { warn: (message, error) => calls.push(["warn", message, error.message]) },
    ...overrides
  });
  return { controller, calls };
}

test("app admin hydration loads runtime model config", async () => {
  const { controller, calls } = createController();

  await controller.hydrateModelConfig();

  assert.deepEqual(calls, [
    ["hydrateRuntimeConfig"],
    ["setRuntimeConfig", { model: { provider: "openai" } }],
    ["setModelConfig", { provider: "openai" }]
  ]);
});

test("app admin hydration falls back to legacy model config", async () => {
  const { controller, calls } = createController({
    stateClient: {
      hydrateRuntimeConfig: async () => null,
      hydrateModelConfig: async () => ({ provider: "fallback" }),
      hydrateWikiLintStatus: async () => ({})
    }
  });

  await controller.hydrateModelConfig();

  assert.deepEqual(calls, [
    ["setRuntimeConfig", null],
    ["setModelConfig", { provider: "fallback" }]
  ]);
});

test("app admin hydration hydrates wiki lint status for admin view", async () => {
  const { controller, calls } = createController();

  await controller.hydrateWikiLintStatus();

  assert.deepEqual(calls, [
    ["shouldHydrateWikiLintStatus", { apiBase: "http://127.0.0.1:1234", currentView: "admin" }],
    ["beginWikiLintStatusHydration"],
    ["hydrateWikiLintStatus"],
    ["applyWikiLintStatus", { ok: true }],
    ["renderAdmin"]
  ]);
});

test("app admin hydration records wiki lint status failures", async () => {
  const { controller, calls } = createController({
    stateClient: {
      hydrateRuntimeConfig: async () => null,
      hydrateModelConfig: async () => ({}),
      hydrateWikiLintStatus: async () => { throw new Error("offline"); }
    }
  });

  await controller.hydrateWikiLintStatus();

  assert.deepEqual(calls, [
    ["shouldHydrateWikiLintStatus", { apiBase: "http://127.0.0.1:1234", currentView: "admin" }],
    ["beginWikiLintStatusHydration"],
    ["failWikiLintStatusHydration"],
    ["warn", "Wiki 清洗状态加载失败", "offline"],
    ["renderAdmin"]
  ]);
});
