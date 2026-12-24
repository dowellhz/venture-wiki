"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresCapabilityReadinessService
} = require("../storage/postgres/migrations/postgres-capability-readiness-service.js");

test("postgres capability readiness accepts an installed pgvector extension", async () => {
  const service = createPostgresCapabilityReadinessService({
    query: async () => ({
      rows: [{
        server_version: "17.10",
        server_version_num: "170010",
        vector_available: true,
        vector_installed: true
      }]
    })
  });

  const result = await service.check();

  assert.equal(result.ok, true);
  assert.equal(result.serverVersion, "17.10");
  assert.equal(result.vectorAvailable, true);
  assert.equal(result.vectorInstalled, true);
});

test("postgres capability readiness reports a server-major pgvector mismatch", async () => {
  const service = createPostgresCapabilityReadinessService({
    query: async () => ({
      rows: [{
        server_version: "16.14",
        server_version_num: "160014",
        vector_available: false,
        vector_installed: false
      }]
    })
  });

  const result = await service.check({ requireVectorInstalled: false });

  assert.equal(result.ok, false);
  assert.match(result.error, /matching server-major/);
  assert.equal(result.serverVersion, "16.14");
});

test("postgres capability readiness allows migration apply before vector is installed", async () => {
  const service = createPostgresCapabilityReadinessService({
    query: async () => ({
      rows: [{
        server_version: "17.10",
        server_version_num: "170010",
        vector_available: true,
        vector_installed: false
      }]
    })
  });

  assert.equal((await service.check({ requireVectorInstalled: false })).ok, true);
  assert.equal((await service.check({ requireVectorInstalled: true })).ok, false);
});
