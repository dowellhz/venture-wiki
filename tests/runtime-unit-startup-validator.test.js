"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  validateRuntimeContractEnvironment,
  validateRuntimeEntrypoint
} = require("../scripts/runtime-unit-startup-validator.js");

test("startup validator resolves every entrypoint through the production catalog", () => {
  assert.deepEqual(validateRuntimeEntrypoint({
    entrypoint: "server.mjs",
    expectedOwner: "wiki-api"
  }), { entrypoint: "server.mjs", owner: "wiki-api" });
  assert.equal(validateRuntimeEntrypoint({
    entrypoint: "scripts/ingest-worker.mjs"
  }).owner, "content-worker");
  assert.throws(() => validateRuntimeEntrypoint({ entrypoint: "scripts/unknown-worker.mjs" }), /not registered/);
  assert.throws(() => validateRuntimeEntrypoint({
    entrypoint: "server.mjs",
    expectedOwner: "content-worker"
  }), /not content-worker/);
});

test("startup validator rejects systemd contract drift but permits unset local metadata", () => {
  assert.deepEqual(validateRuntimeContractEnvironment(), { configured: false });
  const result = validateRuntimeContractEnvironment({
    unitName: "wiki-api",
    contractVersion: "1",
    capabilityVersion: "1"
  });
  assert.equal(result.configured, true);
  assert.throws(() => validateRuntimeContractEnvironment({
    unitName: "wiki-api",
    contractVersion: "2",
    capabilityVersion: "1"
  }), /contract version mismatch/);
  assert.throws(() => validateRuntimeContractEnvironment({
    unitName: "wiki-api",
    contractVersion: "1",
    capabilityVersion: "2"
  }), /capability version mismatch/);
});
