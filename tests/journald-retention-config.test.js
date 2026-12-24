"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { buildJournaldRetentionPlan } = require("../ops/journald-retention-config.js");

test("journald retention is explicitly off by default", () => {
  const plan = buildJournaldRetentionPlan({});
  assert.equal(plan.skipped, true);
  assert.deepEqual(plan.configFiles, []);
});

test("journald global plan writes bounded native retention settings", () => {
  const plan = buildJournaldRetentionPlan({ mode: "global" });

  assert.equal(plan.configFiles[0].path, "/etc/systemd/journald.conf.d/enterprise-wiki-retention.conf");
  assert.match(plan.configFiles[0].content, /SystemMaxUse=1G/);
  assert.match(plan.configFiles[0].content, /SystemKeepFree=3G/);
  assert.match(plan.configFiles[0].content, /MaxRetentionSec=14day/);
  assert.deepEqual(plan.restartUnits, ["systemd-journald.service"]);
});

test("journald namespace plan isolates selected services", () => {
  const plan = buildJournaldRetentionPlan({
    mode: "namespace",
    namespace: "enterprise-wiki",
    serviceNames: ["enterprise-wiki.service", "worker.service"]
  });

  assert.equal(plan.configFiles[0].path, "/etc/systemd/journald@enterprise-wiki.conf.d/retention.conf");
  assert.deepEqual(plan.serviceDropIns.map((item) => item.serviceName), ["enterprise-wiki.service", "worker.service"]);
  assert.match(plan.serviceDropIns[0].content, /LogNamespace=enterprise-wiki/);
});

test("journald retention rejects unsafe names and values", () => {
  assert.throws(() => buildJournaldRetentionPlan({ mode: "namespace", namespace: "../bad" }), /invalid journald namespace/);
  assert.throws(() => buildJournaldRetentionPlan({ mode: "global", maxUse: "1G;rm" }), /invalid journald maxUse/);
});
