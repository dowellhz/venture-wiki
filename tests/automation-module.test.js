"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { composeApplicationModules } = require("../core/application-composition.js");
const {
  AUTOMATION_MODULE_CAPABILITIES,
  createAutomationModule
} = require("../automation/module.js");

test("automation module exposes CN radar query and command contracts", async () => {
  const calls = [];
  const catalog = await composeApplicationModules({
    capabilities: {
      [AUTOMATION_MODULE_CAPABILITIES.CN_RADAR_ADMIN]: {
        getStatus: async (message) => { calls.push(["status", message]); return { ok: true }; },
        saveConfig: async (message) => { calls.push(["configure", message]); return { ok: true }; },
        runAction: async (message) => { calls.push(["action", message]); return { ok: true }; }
      }
    },
    modules: [createAutomationModule()]
  });

  await catalog.executeContract({
    kind: "query", name: "automation.cn-radar.status", version: 1, message: { candidateLimit: "5" }
  });
  await catalog.executeContract({
    kind: "command", name: "automation.cn-radar.configure", version: 1, message: { enabled: "1" }
  });
  await catalog.executeContract({
    kind: "command", name: "automation.cn-radar.action", version: 1, message: { action: "scan" }
  });

  assert.deepEqual(calls, [
    ["status", { candidateLimit: "5" }],
    ["configure", { enabled: "1" }],
    ["action", { action: "scan" }]
  ]);
});

test("automation module fails closed when a CN radar command is missing", async () => {
  await assert.rejects(composeApplicationModules({
    capabilities: {
      [AUTOMATION_MODULE_CAPABILITIES.CN_RADAR_ADMIN]: {
        getStatus: async () => ({ ok: true }),
        saveConfig: async () => ({ ok: true })
      }
    },
    modules: [createAutomationModule()]
  }), /runAction/);
});

test("automation module lets the CN radar worker run through the same capability graph", async () => {
  const calls = [];
  const catalog = await composeApplicationModules({
    capabilities: {
      [AUTOMATION_MODULE_CAPABILITIES.CN_RADAR_RUNNER]: {
        runOnce: async (reason, config) => { calls.push([reason, config]); return { ok: true }; },
        isRunning: () => true
      }
    },
    modules: [createAutomationModule()]
  });
  const service = catalog.getCapability(AUTOMATION_MODULE_CAPABILITIES.SERVICE);

  assert.deepEqual(await service.runCnRadarPass({ reason: "interval", config: { enabled: true } }), { ok: true });
  assert.equal(service.isCnRadarRunning(), true);
  assert.deepEqual(calls, [["interval", { enabled: true }]]);
  assert.equal(catalog.listContributions("workers")[0].value.name, "automation.cn-radar-pass");
});

test("automation module owns maintenance scheduler lifecycle and reverse shutdown", async () => {
  const calls = [];
  const scheduler = (name) => ({
    start: async () => { calls.push(`start:${name}`); },
    close: async () => { calls.push(`close:${name}`); }
  });
  const catalog = await composeApplicationModules({
    capabilities: {
      [AUTOMATION_MODULE_CAPABILITIES.MAINTENANCE_SCHEDULERS]: [
        { name: "automation.knowledge-maintenance-scheduler", service: scheduler("knowledge") },
        { name: "automation.wiki-lint-scheduler", service: scheduler("lint") }
      ]
    },
    modules: [createAutomationModule()]
  });

  const service = catalog.getCapability(AUTOMATION_MODULE_CAPABILITIES.SERVICE);
  assert.deepEqual(await service.startMaintenanceSchedulers(), {
    ok: true,
    started: ["automation.knowledge-maintenance-scheduler", "automation.wiki-lint-scheduler"]
  });
  assert.deepEqual(await service.startMaintenanceSchedulers(), { ok: true, alreadyStarted: true });
  assert.deepEqual(catalog.listContributions("workers").map((item) => item.value.name), [
    "automation.knowledge-maintenance-scheduler",
    "automation.wiki-lint-scheduler"
  ]);
  await catalog.dispose();

  assert.deepEqual(calls, ["start:knowledge", "start:lint", "close:lint", "close:knowledge"]);
});

test("automation module exposes Wiki Lint operations through versioned contracts", async () => {
  const calls = [];
  const record = (name) => async (...args) => {
    calls.push([name, ...args]);
    return { ok: true };
  };
  const catalog = await composeApplicationModules({
    capabilities: {
      [AUTOMATION_MODULE_CAPABILITIES.WIKI_LINT]: {
        readStatus: record("status"),
        runLint: record("run"),
        applyFinding: record("apply"),
        prepareRemediationPatch: record("prepare"),
        applyRemediationPatch: record("apply-remediation"),
        updateConfig: record("configure"),
        invalidateCache: record("invalidate")
      }
    },
    modules: [createAutomationModule()]
  });

  await catalog.executeContract({
    kind: "query", name: "automation.wiki-lint.status", version: 1,
    message: { findingsLimit: 20 }
  });
  await catalog.executeContract({
    kind: "command", name: "automation.wiki-lint.run", version: 1,
    message: { actor: "admin" }
  });
  await catalog.executeContract({
    kind: "command", name: "automation.wiki-lint.invalidate", version: 1,
    message: { targetId: "entry_1" }
  });

  assert.deepEqual(calls, [
    ["status", { findingsLimit: 20 }],
    ["run", { actor: "admin" }],
    ["invalidate", "entry_1"]
  ]);
});

test("Wiki Lint contracts fail closed when the optional owner port is absent", async () => {
  const catalog = await composeApplicationModules({
    capabilities: {
      [AUTOMATION_MODULE_CAPABILITIES.CN_RADAR_RUNNER]: {
        runOnce: async () => ({ ok: true }),
        isRunning: () => false
      }
    },
    modules: [createAutomationModule()]
  });
  const result = await catalog.executeContract({
    kind: "command", name: "automation.wiki-lint.run", version: 1, message: {}
  });

  assert.equal(result.ok, false);
  assert.equal(result.unavailable, true);
});
