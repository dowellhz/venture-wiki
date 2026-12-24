"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntityIdentityBackfillService
} = require("../identity/entity-identity-backfill-service.js");

function records() {
  return {
    公司: [
      { id: "company_2", type: "公司", title: "Beta", status: "草稿" },
      { id: "company_1", type: "公司", title: "Acme", status: "已发布" }
    ],
    人物: [{ id: "person_1", type: "人物", title: "Jane", status: "已发布" }],
    overseas: [{ id: "us_1", title: "US Acme", status: "published" }]
  };
}

test("identity backfill defaults to a bounded non-mutating preview", async () => {
  const data = records();
  let writes = 0;
  const service = createEntityIdentityBackfillService({
    readEntriesByType: async (type) => data[type],
    readUsCompanies: async () => data.overseas,
    projectEntryIdentity: async () => { writes += 1; },
    projectUsCompanyIdentity: async () => { writes += 1; },
    projectUsCompanyFundingRelationships: async () => { writes += 1; }
  });

  const result = await service.run({ limit: 2 });

  assert.equal(result.ok, true);
  assert.equal(result.execute, false);
  assert.equal(result.selected, 2);
  assert.equal(writes, 0);
  assert.deepEqual(result.targets.map((item) => item.id), ["company_1", "person_1"]);
});

test("identity backfill applies selected records idempotently and reports partial failures", async () => {
  const data = records();
  const calls = [];
  const service = createEntityIdentityBackfillService({
    readEntriesByType: async (type) => data[type],
    readUsCompanies: async () => data.overseas,
    projectEntryIdentity: async (entry) => {
      calls.push(["entry", entry.id]);
      return entry.id === "person_1" ? { ok: false, error: "conflict" } : { ok: true };
    },
    projectUsCompanyIdentity: async ({ companyId }) => {
      calls.push(["overseas", companyId]);
      return { ok: true };
    },
    projectUsCompanyFundingRelationships: async ({ companyId }) => {
      calls.push(["relationships", companyId]);
      return { ok: true, projected: 2 };
    }
  });

  const result = await service.run({ execute: true, limit: 10 });

  assert.equal(result.ok, true);
  assert.equal(result.projected, 2);
  assert.equal(result.failed, 1);
  assert.deepEqual(calls, [
    ["entry", "company_1"],
    ["entry", "person_1"],
    ["overseas", "us_1"],
    ["relationships", "us_1"]
  ]);
});

test("identity backfill retains an overseas identity when relationship projection needs retry", async () => {
  const data = records();
  const service = createEntityIdentityBackfillService({
    readEntriesByType: async (type) => data[type],
    readUsCompanies: async () => data.overseas,
    projectEntryIdentity: async () => ({ ok: true }),
    projectUsCompanyIdentity: async () => ({ ok: true }),
    projectUsCompanyFundingRelationships: async () => ({
      ok: false,
      code: "INVESTOR_RELATIONSHIP_SOURCE_REVISION_REQUIRED",
      error: "funding projection source revision required",
      contentRetained: true
    })
  });

  const result = await service.run({ execute: true, ids: ["us_1"] });

  assert.equal(result.projected, 0);
  assert.equal(result.failed, 1);
  assert.equal(result.results[0].relationshipProjection.contentRetained, true);
});

test("identity backfill CLI remains dry-run unless execute is explicit", async () => {
  const { parseArgs } = await import("../scripts/backfill-entity-identities.mjs");

  assert.deepEqual(parseArgs([]), {
    execute: false,
    expectedCommit: "",
    ids: [],
    limit: 100,
    help: false
  });
  assert.deepEqual(parseArgs(["--execute", "--expected-commit", "a".repeat(40), "--id", "company_1", "--limit", "5"]), {
    execute: true,
    expectedCommit: "a".repeat(40),
    ids: ["company_1"],
    limit: 5,
    help: false
  });
});
