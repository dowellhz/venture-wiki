"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createCircuitProtectedSearchEngine } = require("../browser-search/circuit-protected-search-engine.js");

test("protected engine preserves adapter contracts and reports circuit health", async () => {
  const calls = [];
  const engine = {
    name: "bing",
    capabilities: { categories: ["general"] },
    search: async (input) => { calls.push(["search", input]); return { results: [] }; },
    updateConfig: (input) => { calls.push(["config", input]); }
  };
  const protectedEngine = createCircuitProtectedSearchEngine({
    engine,
    executionPolicy: {
      execute: (operation) => operation(),
      updateConfig: (input) => { calls.push(["policy", input]); },
      status: () => ({ activeRequests: 0 })
    },
    circuitBreaker: {
      execute: (operation) => operation(),
      status: () => ({ status: "healthy" })
    }
  });
  assert.equal(protectedEngine.name, "bing");
  await protectedEngine.search({ query: "test" });
  protectedEngine.updateConfig({ timeoutMs: 10, engineConfig: { bing: { timeoutMs: 20 } } });
  assert.deepEqual(calls.map(([type]) => type), ["search", "policy", "config"]);
  assert.equal(calls[2][1].timeoutMs, 20);
  assert.equal(protectedEngine.status().execution.activeRequests, 0);
  assert.equal(protectedEngine.status().health.status, "healthy");
  assert.deepEqual(protectedEngine.status().capabilities.categories, ["general"]);
});
