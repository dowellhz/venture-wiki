"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresUsCompanyRadarFundingUpdateStore
} = require("../storage/postgres/us-company/postgres-us-company-radar-funding-update-store.js");

test("postgres radar funding update commits company, funding, source and version in one transaction", async () => {
  const calls = [];
  const tx = {
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/MAX\(version_no\)/.test(sql)) return { rows: [{ max_version: 2 }] };
      return { rows: [] };
    }
  };
  const store = createPostgresUsCompanyRadarFundingUpdateStore({
    withClient: async (fn) => fn(tx),
    stableHash: () => "hash",
    dateOrNull: (value) => value || null,
    upsertUsCompanyRecordWithQuery: async (_query, companyId) => calls.push({ sql: "UPSERT_COMPANY", params: [companyId] })
  });
  const result = await store.commitUsCompanyRadarFundingUpdate({
    company: { id: "us_acme", title: "Acme AI" },
    source: { id: "source_1", url: "https://news.test/acme", title: "Acme funding" },
    fundingBundle: { claims: [], canonicalEvents: [], projection: null },
    version: { snapshot: { id: "us_acme" }, createdAt: "2026-08-05T00:00:00.000Z" },
    meta: { companyId: "us_acme", updatedAt: "2026-08-05T00:00:00.000Z" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.versionNo, 3);
  assert.equal(calls.some((call) => call.sql === "UPSERT_COMPANY"), true);
  assert.equal(calls.some((call) => /wiki_us_company_sources/.test(call.sql)), true);
  assert.equal(calls.some((call) => /wiki_us_company_versions/.test(call.sql)), true);
  assert.equal(calls.some((call) => /wiki_us_company_funding_claims/.test(call.sql)), true);
});
