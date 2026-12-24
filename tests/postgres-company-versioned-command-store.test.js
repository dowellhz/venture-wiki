"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresCompanyVersionedCommandStore
} = require("../storage/postgres/company/postgres-company-versioned-command-store.js");

test("company versioned command store exposes the four atomic write boundaries", () => {
  const store = createPostgresCompanyVersionedCommandStore();

  assert.deepEqual(Object.keys(store).sort(), [
    "applyCompanyDirectoryClassification",
    "commitCompanyFundingParticipantRepair",
    "commitCompanyProfileV2Backfill",
    "updateCompanyProfileIsolation"
  ]);
  assert.ok(Object.values(store).every((value) => typeof value === "function"));
  assert.equal(Object.isFrozen(store), true);
});

test("company versioned commands reject incomplete inputs before opening a transaction", async () => {
  const store = createPostgresCompanyVersionedCommandStore();

  const results = await Promise.all([
    store.applyCompanyDirectoryClassification(),
    store.updateCompanyProfileIsolation(""),
    store.commitCompanyFundingParticipantRepair({
      entryId: "company_1",
      nextEntry: { id: "company_2", type: "公司" }
    }),
    store.commitCompanyProfileV2Backfill({
      before: { id: "company_1", type: "公司", title: "示例", entryRevision: 1 },
      nextEntry: { id: "company_2", type: "公司", title: "示例" }
    })
  ]);

  assert.ok(results.every((result) => result.ok === false));
  assert.match(results[0].error, /classification required/);
  assert.match(results[1].error, /entryId required/);
  assert.match(results[2].error, /matching entryId and nextEntry required/);
  assert.match(results[3].error, /matching before and nextEntry required/);
});
