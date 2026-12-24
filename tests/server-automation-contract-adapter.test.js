"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createAutomationContractAdapter
} = require("../server/server-automation-contract-adapter.js");

test("Automation adapter preserves Wiki Lint service shape over versioned contracts", async () => {
  const calls = [];
  const service = createAutomationContractAdapter({
    applicationModuleCatalog: {
      executeContract: async (request) => {
        calls.push(request);
        return { ok: true };
      }
    }
  });

  await service.getCnRadarStatus({ candidateLimit: 20 });
  await service.configureCnRadar({ enabled: "1" });
  await service.runCnRadarAction({ action: "scan" });
  await service.readStatus({ findingsLimit: 20 });
  await service.runLint({ actor: "admin" });
  await service.applyFinding({ findingId: "finding_1" });
  await service.prepareRemediationPatch({ findingId: "finding_1" });
  await service.applyRemediationPatch({ findingId: "finding_1" });
  await service.updateConfig({ mode: "review-first" });
  await service.invalidateCache("entry_1");

  assert.deepEqual(calls, [
    query("automation.cn-radar.status", { candidateLimit: 20 }),
    command("automation.cn-radar.configure", { enabled: "1" }),
    command("automation.cn-radar.action", { action: "scan" }),
    query("automation.wiki-lint.status", { findingsLimit: 20 }),
    command("automation.wiki-lint.run", { actor: "admin" }),
    command("automation.wiki-lint.apply-finding", { findingId: "finding_1" }),
    command("automation.wiki-lint.remediation.prepare", { findingId: "finding_1" }),
    command("automation.wiki-lint.remediation.apply", { findingId: "finding_1" }),
    command("automation.wiki-lint.configure", { mode: "review-first" }),
    command("automation.wiki-lint.invalidate", { targetId: "entry_1" })
  ]);
});

test("Automation adapter requires an application module catalog", () => {
  assert.throws(() => createAutomationContractAdapter(), /application module catalog is required/);
});

function query(name, message) {
  return { kind: "query", name, version: 1, message };
}

function command(name, message) {
  return { kind: "command", name, version: 1, message };
}
