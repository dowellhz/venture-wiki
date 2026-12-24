"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createReportingContractAdapter
} = require("../server/server-reporting-contract-adapter.js");

test("reporting adapter maps Entry PDF and weekly financing to versioned contracts", async () => {
  const calls = [];
  const adapter = createReportingContractAdapter({
    applicationModuleCatalog: {
      executeContract: async (request) => { calls.push(request); return { ok: true }; }
    }
  });

  await adapter.renderEntryPdf("entry_1");
  await adapter.list("admin");
  await adapter.readFeed("admin", { limit: 10 });
  await adapter.subscribe({ actor: "admin", refId: "entry_1" });
  await adapter.unsubscribe({ actor: "admin", refId: "entry_1" });
  await adapter.markSeen({ actor: "admin" });
  await adapter.getStatus({ limit: 5 });
  await adapter.generateDigest({ from: "2026-10-01" });
  await adapter.runResearchForDigest({ id: "weekly_1" });
  await adapter.sendExistingDigestEmail({ id: "weekly_1", test: true });
  await adapter.listEmailSubscriptions();
  await adapter.subscribeEmail({ email: "a@example.com" });
  await adapter.unsubscribeEmail({ email: "a@example.com" });

  assert.deepEqual(calls.map(({ kind, name }) => [kind, name]), [
    ["query", "reporting.entry-pdf.render"],
    ["query", "reporting.entity-watch.list"],
    ["query", "reporting.entity-watch.feed"],
    ["command", "reporting.entity-watch.subscribe"],
    ["command", "reporting.entity-watch.unsubscribe"],
    ["command", "reporting.entity-watch.seen"],
    ["query", "reporting.weekly-financing.status"],
    ["command", "reporting.weekly-financing.generate"],
    ["command", "reporting.weekly-financing.research"],
    ["command", "reporting.weekly-financing.send"],
    ["query", "reporting.weekly-financing.subscriptions"],
    ["command", "reporting.weekly-financing.subscribe"],
    ["command", "reporting.weekly-financing.unsubscribe"]
  ]);
  assert.deepEqual(calls[0].message, { entryId: "entry_1" });
  assert.deepEqual(calls[2].message, { actor: "admin", options: { limit: 10 } });
});

test("reporting adapter requires an application module catalog", () => {
  assert.throws(() => createReportingContractAdapter(), /catalog is required/);
});
