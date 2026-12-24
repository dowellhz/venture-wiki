"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresEntryStoragePreparationService
} = require("../storage/postgres/postgres-entry-storage-preparation-service.js");

test("postgres entry preparation strips transient revision and delegates report externalization", async () => {
  let received;
  const service = createPostgresEntryStoragePreparationService({
    industryReportStore: {
      prepareEntryForStorage: async (entry) => {
        received = entry;
        return { ...entry, externalized: true };
      }
    }
  });
  const result = await service.prepare({
    id: "entry-1",
    title: "Acme",
    type: "公司",
    content: "Acme builds software.",
    entryRevision: "transient"
  });

  assert.equal(received.entryRevision, undefined);
  assert.equal(result.externalized, true);
  assert.ok(received.searchDocument);
});
