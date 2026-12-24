"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  DATA_ACCESS_CAPABILITIES
} = require("../storage/data-access/runtime-data-access.js");
const {
  createPostgresCnRadarRuntimeStorage,
  createPostgresContentWorkerRuntimeStorage,
  createPostgresMaintenanceRuntimeStorage,
  createPostgresOverseasRadarRuntimeStorage,
  createPostgresReportingRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  createPostgresServerRuntimeStorage
} = require("../storage/data-access/postgres-server-runtime-storage.js");
const {
  ENTRY_PRESENTATION_STORE_METHODS
} = require("../storage/presentation/entry-presentation-repository.js");

const { assertFinancingRadarWorkerStorage } = require("../radar-company/financing-radar-storage-capabilities.js");

const CASES = [
  ["serverRuntime", createPostgresServerRuntimeStorage],
  ["contentWorker", createPostgresContentWorkerRuntimeStorage],
  ["maintenance", createPostgresMaintenanceRuntimeStorage],
  ["cnRadar", createPostgresCnRadarRuntimeStorage],
  ["overseasRadar", createPostgresOverseasRadarRuntimeStorage],
  ["reporting", createPostgresReportingRuntimeStorage]
];

for (const [name, createStorage] of CASES) {
  test(`PostgreSQL ${name} runtime satisfies its complete capability contract`, async () => {
    const storage = createStorage({ connectionString: "" });
    try {
      assert.deepEqual(Object.keys(storage.dataAccess), DATA_ACCESS_CAPABILITIES[name]);
      assert.equal(Object.isFrozen(storage.dataAccess), true);
      if (name === "cnRadar") assertFinancingRadarWorkerStorage({ ...storage.dataAccess, isEnabled: () => true });
      if (name === "overseasRadar") assert.equal(typeof storage.dataAccess.readUsCompanyEvidenceArchiveInput, "function");
    } finally {
      await storage.dataAccess.close?.();
    }
  });
}

test("maintenance research graph port exposes domain operations without raw SQL handles", async () => {
  const storage = createPostgresMaintenanceRuntimeStorage({ connectionString: "" });
  try {
    assert.equal(storage.researchGraphPort.query, undefined);
    assert.equal(storage.researchGraphPort.withClient, undefined);
    assert.equal(typeof storage.researchGraphPort.repository.readReportGraph, "function");
    assert.equal(typeof storage.researchGraphPort.repository.readIndustryReportRelationRows, "function");
  } finally {
    await storage.dataAccess.close?.();
  }
});

test("content worker runtime exposes the complete entry presentation store contract", async () => {
  const storage = createPostgresContentWorkerRuntimeStorage({ connectionString: "" });
  try {
    for (const method of ENTRY_PRESENTATION_STORE_METHODS) {
      assert.equal(typeof storage.dataAccess[method], "function", `${method} must be available`);
    }
  } finally {
    await storage.dataAccess.close?.();
  }
});

test("production API exposes bounded overseas directory, search and usage readers", async () => {
  const storage = createPostgresServerRuntimeStorage({ connectionString: "" });
  try {
    for (const method of [
      "readUsCompanyDirectoryPage", "readUsCompanyDirectoryRecords", "searchUsCompanyRecords",
      "readTokenUsageGrandTotals", "readTokenUsagePeriodAggregates", "readTokenUsagePeriodCoverage"
    ]) assert.equal(typeof storage.dataAccess[method], "function", method);
  } finally {
    await storage.dataAccess.close();
  }
});
