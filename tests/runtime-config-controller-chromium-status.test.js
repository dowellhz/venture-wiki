"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

global.window = global;
require("../frontend/runtime-config-controller.js");

test("runtime config controller hydrates Chromium status and runs a controlled probe", async () => {
  let runtimeConfig = { chromiumSearch: {} };
  const calls = [];
  const controller = global.WikiRuntimeConfigController.createRuntimeConfigController({
    apiBase: "/api",
    apiClient: {
      requestJson: async (path) => { calls.push(["get", path]); return { ok: true, payload: { search: { engines: { bing: { health: { status: "healthy" } } } } } }; },
      postJson: async (path, body) => { calls.push(["post", path, body]); return { ok: true, engine: body.engine }; }
    },
    getRuntimeConfig: () => runtimeConfig,
    setRuntimeConfig: (value) => { runtimeConfig = value; },
    setWebSearchTestResult: () => {},
    getWebSearchTestResult: () => null,
    hydrateAuditEvents: async () => {},
    renderAdmin: () => {},
    runtimeConfigFormView: { readInputValue: () => "Acme" }
  });
  await controller.refreshChromiumSearchStatus();
  assert.equal(runtimeConfig.chromiumSearch.runtimeStatus.search.engines.bing.health.status, "healthy");
  await controller.probeChromiumSearchEngine("bing");
  assert.equal(calls.some((call) => call[1] === "/api/chromium-search-engine-probe" && call[2].engine === "bing"), true);
});

test("runtime config controller resolves a provider selection to its role-specific profile", () => {
  let runtimeConfig = {
    model: {
      activeId: "deepseek-main",
      qaActiveId: "deepseek-qa",
      profiles: [
        { id: "deepseek-main", provider: "deepseek", model: "deepseek-v4-flash" },
        { id: "deepseek-qa", provider: "deepseek", model: "deepseek-v4-pro" },
        { id: "openai", provider: "openai", model: "gpt-4o" },
        { id: "openai-main", provider: "openai", model: "gpt-4.1" },
        { id: "openai-qa", provider: "openai", model: "gpt-4o-mini" }
      ]
    }
  };
  const controller = global.WikiRuntimeConfigController.createRuntimeConfigController({
    apiBase: "",
    getRuntimeConfig: () => runtimeConfig,
    setRuntimeConfig: (value) => { runtimeConfig = value; },
    renderAdmin: () => {}
  });

  controller.selectRuntimeModelProfile("openai", "main");
  controller.selectRuntimeModelProfile("openai", "qa");

  assert.equal(runtimeConfig.model.activeId, "openai-main");
  assert.equal(runtimeConfig.model.qaActiveId, "openai-qa");
});
