"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  resolveIngestWorkerStorageFactory
} = require("../scripts/ingest-worker-storage-factory.js");

test("split ingest workers receive only their runtime-unit storage factory", () => {
  const content = () => "content";
  const maintenance = () => "maintenance";
  const factories = {
    "content-worker": content,
    "knowledge-maintenance-worker": maintenance
  };

  assert.equal(resolveIngestWorkerStorageFactory({ mode: "content-worker" }, factories), content);
  assert.equal(resolveIngestWorkerStorageFactory({ mode: "knowledge-maintenance-worker" }, factories), maintenance);
  assert.equal(resolveIngestWorkerStorageFactory({ mode: "legacy" }, factories), content);
});

test("unknown runtime units fail before worker storage is created", () => {
  assert.throws(
    () => resolveIngestWorkerStorageFactory({ mode: "unknown" }, {}),
    (error) => error.code === "RUNTIME_STORAGE_FACTORY_MISSING"
  );
});
