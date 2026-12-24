"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  evaluateRelationPerformance
} = require("../content-relation/relation-performance-acceptance-service.js");
const {
  parseArgs,
  resolveInternalApiToken,
  runPerformanceAudit
} = require("../scripts/audit-content-relation-performance.js");

test("relation performance acceptance requires samples, P95, and low failures", () => {
  const report = evaluateRelationPerformance({
    operations: {
      entity: operation({ samples: 50, p95: 300 }),
      graph: operation({ samples: 50, p95: 1200 })
    }
  }, {
    operations: ["entity", "graph"],
    minimumSamples: 30,
    maximumP95Ms: 1000,
    maximumFailureRate: 0.02
  });

  assert.equal(report.ready, false);
  assert.equal(report.operations.entity.ready, true);
  assert.equal(report.operations.graph.gates.p95WithinLimit, false);
});

test("relation performance acceptance fails closed for missing operation samples", () => {
  const report = evaluateRelationPerformance({ operations: {} }, {
    operations: ["entity"],
    minimumSamples: 10
  });

  assert.equal(report.ready, false);
  assert.equal(report.operations.entity.gates.enoughSamples, false);
  assert.equal(report.operations.entity.gates.failureRateWithinLimit, false);
});

test("relation performance audit CLI parses thresholds and enforces readiness", async () => {
  assert.deepEqual(parseArgs([
    "--assert-ready",
    "--base-url", "http://127.0.0.1:9999/",
    "--minimum-samples", "20",
    "--maximum-p95-ms", "800",
    "--maximum-failure-rate", "0.01",
    "--operations", "entity,graph"
  ]), {
    assertReady: true,
    baseUrl: "http://127.0.0.1:9999",
    minimumSamples: 20,
    maximumP95Ms: 800,
    maximumFailureRate: 0.01,
    operations: ["entity", "graph"]
  });
  const result = await runPerformanceAudit({
    options: {
      assertReady: true,
      baseUrl: "http://127.0.0.1:1234",
      operations: ["entity"],
      minimumSamples: 30,
      maximumP95Ms: 1000,
      maximumFailureRate: 0.02
    },
    token: "secret",
    request: async (url, options) => {
      assert.equal(url, "http://127.0.0.1:1234/api/content-relations/metrics");
      assert.equal(options.headers["x-internal-worker-token"], "secret");
      return {
        ok: true,
        json: async () => ({ ok: true, metrics: { operations: {} } })
      };
    },
    output: () => {}
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /performance gates/);
});

test("relation performance audit resolves the service token file when env is empty", async () => {
  const reads = [];
  const token = await resolveInternalApiToken({
    rootDir: "/srv/wiki",
    env: {},
    readText: async (file, encoding) => {
      reads.push([file, encoding]);
      return " persisted-token\n";
    }
  });

  assert.equal(token, "persisted-token");
  assert.deepEqual(reads, [["/srv/wiki/data/internal-api-token", "utf8"]]);
  assert.equal(await resolveInternalApiToken({
    rootDir: "/srv/wiki",
    env: { INTERNAL_API_TOKEN: " env-token " },
    readText: async () => assert.fail("token file must not be read")
  }), "env-token");
});

function operation({ samples, p95, requests = samples, failures = 0 }) {
  return {
    requests,
    failures,
    latencyMs: { samples, p95 }
  };
}

test("metrics audit keeps worker credentials local and refuses redirects", async () => {
  const request = async (_endpoint, options) => {
    assert.equal(options.redirect, "error");
    return { ok: true, json: async () => ({ metrics: {} }) };
  };
  await assert.rejects(runPerformanceAudit({
    options: { baseUrl: "https://metrics.example.test" }, token: "fixture",
    request: async () => assert.fail("no credential-bearing request allowed")
  }), /loopback/);
  await runPerformanceAudit({ options: parseArgs([]), token: "fixture", request, output: () => {} });
});
