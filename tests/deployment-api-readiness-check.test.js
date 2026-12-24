"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

test("deployment API readiness accepts independent liveness and readiness responses", async () => {
  const { checkDeploymentApiReadiness } = await import("../scripts/deployment-api-readiness-check.mjs");
  const calls = [];
  const result = await checkDeploymentApiReadiness({
    baseUrl: "http://127.0.0.1:1234/",
    fetchImpl: async (url) => {
      calls.push(url);
      return response(url.endsWith("/api/health")
        ? { ok: true, kind: "liveness", time: "health-time" }
        : { ok: true, kind: "readiness", mode: "postgres", time: "ready-time" });
    }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [
    "http://127.0.0.1:1234/api/health",
    "http://127.0.0.1:1234/api/ready"
  ]);
  assert.equal(result.readiness.mode, "postgres");
});

test("deployment API readiness fails closed when storage readiness is unavailable", async () => {
  const { checkDeploymentApiReadiness } = await import("../scripts/deployment-api-readiness-check.mjs");
  const result = await checkDeploymentApiReadiness({
    baseUrl: "http://127.0.0.1:1234",
    fetchImpl: async (url) => response(
      url.endsWith("/api/health")
        ? { ok: true, kind: "liveness" }
        : { ok: false, kind: "readiness", mode: "postgres" },
      url.endsWith("/api/ready") ? 503 : 200
    )
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /readiness check failed with HTTP 503/);
});

test("deployment API readiness uses the shared retry boundary", async () => {
  const { checkDeploymentApiReadiness } = await import("../scripts/deployment-api-readiness-check.mjs");
  let readinessReads = 0;
  const result = await checkDeploymentApiReadiness({
    baseUrl: "http://127.0.0.1:1234",
    attempts: 2,
    delayMs: 1,
    sleep: async () => {},
    fetchImpl: async (url) => {
      if (url.endsWith("/api/health")) return response({ ok: true, kind: "liveness" });
      readinessReads += 1;
      return response(
        { ok: readinessReads > 1, kind: "readiness", mode: "postgres" },
        readinessReads > 1 ? 200 : 503
      );
    }
  });

  assert.equal(result.ok, true);
  assert.equal(readinessReads, 2);
});

test("deployment API readiness verifies the activated commit and catalog contract", async () => {
  const { checkDeploymentApiReadiness } = await import("../scripts/deployment-api-readiness-check.mjs");
  const commit = "a".repeat(40);
  const result = await checkDeploymentApiReadiness({
    baseUrl: "http://127.0.0.1:1234",
    expectedCommit: commit,
    expectedRef: "main",
    runtimeUnit: "wiki-api",
    fetchImpl: async (url) => response(url.endsWith("/api/health") ? {
      ok: true,
      kind: "liveness",
      deployment: { commit, ref: "main" },
      runtimeUnit: { name: "wiki-api", contractVersion: "1", capabilityVersion: "1" }
    } : { ok: true, kind: "readiness", mode: "postgres" })
  });

  assert.equal(result.ok, true);
  assert.equal(result.liveness.deployment.commit, commit);
});

test("deployment API readiness rejects stale commits and incompatible contracts", async () => {
  const { checkDeploymentApiReadiness } = await import("../scripts/deployment-api-readiness-check.mjs");
  const base = {
    baseUrl: "http://127.0.0.1:1234",
    expectedCommit: "a".repeat(40),
    expectedRef: "main",
    runtimeUnit: "wiki-api"
  };
  const stale = await checkDeploymentApiReadiness({
    ...base,
    fetchImpl: async (url) => response(url.endsWith("/api/health") ? {
      ok: true,
      kind: "liveness",
      deployment: { commit: "b".repeat(40), ref: "main" },
      runtimeUnit: { name: "wiki-api", contractVersion: "1", capabilityVersion: "1" }
    } : { ok: true, kind: "readiness", mode: "postgres" })
  });
  assert.equal(stale.ok, false);
  assert.match(stale.error, /commit/);

  const incompatible = await checkDeploymentApiReadiness({
    ...base,
    fetchImpl: async (url) => response(url.endsWith("/api/health") ? {
      ok: true,
      kind: "liveness",
      deployment: { commit: "a".repeat(40), ref: "main" },
      runtimeUnit: { name: "wiki-api", contractVersion: "2", capabilityVersion: "1" }
    } : { ok: true, kind: "readiness", mode: "postgres" })
  });
  assert.equal(incompatible.ok, false);
  assert.match(incompatible.error, /runtime contract/);
});

function response(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => String(name).toLowerCase() === "cache-control" ? "no-store" : ""
    },
    json: async () => payload
  };
}
