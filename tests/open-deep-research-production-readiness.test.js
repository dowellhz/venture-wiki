"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("ODR production readiness requires isolated persistence and licensed runtime", async () => {
  const { evaluateOpenDeepResearchProductionReadiness } = await import(
    "../scripts/open-deep-research-production-readiness.mjs"
  );
  const result = evaluateOpenDeepResearchProductionReadiness({
    wikiDatabaseUri: "postgres://wiki:secret@db.local/wiki",
    databaseUri: "postgres://wiki:secret@db.local/wiki",
    redisUri: "",
    licenseKey: "",
    langsmithApiKey: "",
    standaloneImage: ""
  }, {
    commandAvailable: () => false
  });

  assert.equal(result.ok, false);
  assert.deepEqual(result.failed, [
    "langgraph_license",
    "langsmith_api_key",
    "redis_uri",
    "standalone_image",
    "dedicated_database",
    "docker",
    "docker_compose"
  ]);
  assert.doesNotMatch(JSON.stringify(result), /secret/);
});

test("ODR production readiness accepts a complete standalone topology", async () => {
  const { evaluateOpenDeepResearchProductionReadiness } = await import(
    "../scripts/open-deep-research-production-readiness.mjs"
  );
  const calls = [];
  const result = evaluateOpenDeepResearchProductionReadiness({
    wikiDatabaseUri: "postgres://wiki:secret@db.local/wiki",
    databaseUri: "postgresql://odr:secret@db.local/open_deep_research",
    redisUri: "rediss://redis.local:6380/3",
    licenseKey: "license",
    langsmithApiKey: "api-key",
    standaloneImage: "registry.local/open-deep-research:sha-123"
  }, {
    commandAvailable: (command, args) => {
      calls.push([command, args]);
      return true;
    }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(calls, [
    ["docker", ["--version"]],
    ["docker", ["compose", "version"]]
  ]);
});

test("ODR database identity ignores credentials but distinguishes database names", async () => {
  const { evaluateOpenDeepResearchProductionReadiness } = await import(
    "../scripts/open-deep-research-production-readiness.mjs"
  );
  const result = evaluateOpenDeepResearchProductionReadiness({
    wikiDatabaseUri: "postgres://wiki:one@db.local:5432/wiki?sslmode=require",
    databaseUri: "postgres://odr:two@db.local:5432/odr?sslmode=require",
    redisUri: "redis://redis.local/2",
    licenseKey: "license",
    langsmithApiKey: "api-key",
    standaloneImage: "open-deep-research:stable"
  }, {
    commandAvailable: () => true
  });

  assert.equal(result.checks.find((check) => check.code === "dedicated_database").ok, true);
});
