"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createDurablePipelineStore } = require("./helpers/durable-pipeline-store.js");
const { publicationAlerts } = require("../shared/radar-publication-health.js");
const { publicationMetricsSql } = require("../storage/postgres/radar/publication-metrics.js");
const { buildFinancingRadarHealth } = require("../radar-company/financing-radar-health-service.js");
const { createFinancingPublicationMonitor } = require("../radar-company/financing-publication-monitor.js");
const { buildDiscoveryHealthAssessment } = require("../us-company/discovery-health-alert-service.js");

test("daily publication counters use Shanghai boundaries and published rows, not discovery totals", () => {
  assert.match(publicationMetricsSql("cn"), /wiki_entries/);
  assert.match(publicationMetricsSql("overseas"), /wiki_us_companies/);
  for (const domain of ["cn", "overseas"]) {
    const sql = publicationMetricsSql(domain);
    assert.match(sql, /Asia\/Shanghai/);
    assert.match(sql, /status='已发布'/);
    assert.doesNotMatch(sql, /radar_candidates/);
  }
  assert.throws(() => publicationMetricsSql("unknown"), TypeError);
});

test("both radars warn on actual output drops even after successful discovery", () => {
  const publications = { last24h: 0, last48h: 0, previous7d: 22 };
  const run = { status: "succeeded", finishedAt: "2026-12-24T01:00:00Z", found: 23 };
  const cn = buildFinancingRadarHealth({ publications }, run, { enabled: "1" }, new Date(run.finishedAt));
  assert.equal(cn.status, "critical");
  const us = buildDiscoveryHealthAssessment({ runs: [run], discoveryMetrics: { publications } });
  assert.equal(us.alerts[0].code, "zero_company_publications");
  assert.equal(us.status, "critical");
  assert.deepEqual(buildDiscoveryHealthAssessment({ discoveryMetrics: { publications },
    config: { autoPublishEnabled: "0" } }).alerts, []);
  assert.deepEqual(publicationAlerts(null), []);
  assert.equal(publicationAlerts({ ...publications, last48h: 2 })[0].severity, "warning");
  assert.equal(publicationAlerts({ ...publications, last24h: 1, last48h: 2, previous7d: 35 })[0].code, "low_company_publications");
  assert.deepEqual(publicationAlerts({ ...publications, last24h: 1, last48h: 2, previous7d: 7 }), []);
});

test("durable monitor deduplicates across restart and an unavailable observation cannot falsely clear it", async () => {
  let publications = { last24h: 0, last48h: 2, previous7d: 10 };
  const store = { ...createDurablePipelineStore(),
    readFinancingRadarStatusState: async () => ({ financingRadarMetrics: { publications } }) };
  const events = [];
  const observe = () => createFinancingPublicationMonitor({
    store, appendAuditEvent: async (_type, detail) => events.push(detail.event)
  })();
  await observe();
  await observe();
  publications = null;
  await observe();
  assert.deepEqual(events, ["active"]);
  publications = { last24h: 1, last48h: 3, previous7d: 10 };
  await observe();
  await observe();
  assert.deepEqual(events, ["active", "recovered"]);
});
