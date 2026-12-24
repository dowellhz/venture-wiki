"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  dedupeCompaniesByName,
  normalizeCompanyNameForIdentity,
  rowToCompany,
  rowToVersion
} = require("../storage/postgres/us-company/postgres-us-company-record-mapper.js");

test("US company record mapper hydrates company and version rows", () => {
  const company = rowToCompany({
    id: "us_1",
    title: "Acme AI",
    status: "published",
    summary: "Database summary",
    website: "https://acme.example",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-02T00:00:00.000Z",
    data: { summary: "stale", nameEn: "Acme AI" }
  });
  const version = rowToVersion({
    id: "version_1",
    company_id: "us_1",
    version_no: "2",
    snapshot: { title: "Acme AI" },
    diff: { summary: ["old", "new"] },
    created_at: "2026-01-03T00:00:00.000Z"
  });

  assert.equal(company.summary, "Database summary");
  assert.equal(company.nameEn, "Acme AI");
  assert.equal(company.usCompanyStorageVersion, 2);
  assert.equal(version.versionNo, 2);
  assert.equal(version.companyId, "us_1");
});

test("US company record mapper dedupes normalized identities", () => {
  const companies = dedupeCompaniesByName([
    { id: "older", title: "Acme AI Inc.", updatedAt: "2026-01-01T00:00:00.000Z" },
    { id: "newer", title: "Acme AI", updatedAt: "2026-01-02T00:00:00.000Z", summary: "complete" }
  ]);

  assert.equal(normalizeCompanyNameForIdentity("Acme AI Inc."), "acme ai");
  assert.deepEqual(companies.map((company) => company.id), ["newer"]);
  assert.equal(rowToCompany({}), null);
  assert.equal(rowToVersion({}), null);
});
