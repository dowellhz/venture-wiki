"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  attachCrawlerRuntimeStatus,
  createRuntimeConfigQueryService
} = require("../operations/runtime-config-query-service.js");

test("runtime config query service exposes model, editable and consistency projections", async () => {
  const crawlerConfig = { defaultEngine: "bing" };
  const editable = {
    crawler: { startupSites: [{ id: "site_a", enabled: "1" }] }
  };
  const service = createRuntimeConfigQueryService({
    getModelConfig: (config) => ({ activeId: "main", crawler: config }),
    getEditableRuntimeConfig: (config) => ({ ...editable, crawlerConfig: config }),
    getRuntimeCrawlerConfig: () => crawlerConfig,
    checkRuntimeConfigConsistency: async () => ({ ok: true }),
    readCrawlerStatuses: () => ({ site_a: { status: "ready" } })
  });

  assert.deepEqual(await service.readModelConfig(), {
    activeId: "main",
    crawler: crawlerConfig
  });
  assert.deepEqual(await service.readRuntimeConfig(), {
    ...editable,
    crawler: {
      startupSites: [{ id: "site_a", enabled: "1", lastStatus: { status: "ready" } }]
    },
    crawlerConfig,
    consistency: { ok: true }
  });
  assert.deepEqual(await service.readConsistency(), { ok: true });
  assert.equal(editable.crawler.startupSites[0].lastStatus, undefined);
});

test("runtime config query service fails closed for missing readers", async () => {
  await assert.rejects(
    createRuntimeConfigQueryService().readModelConfig(),
    /model config reader unavailable/
  );
  const service = createRuntimeConfigQueryService({
    getModelConfig: () => ({}),
    getEditableRuntimeConfig: () => ({}),
    getRuntimeCrawlerConfig: () => ({})
  });
  await assert.rejects(service.readConsistency(), /consistency reader unavailable/);
  assert.deepEqual(attachCrawlerRuntimeStatus({ crawler: {} }, {}), { crawler: {} });
});
