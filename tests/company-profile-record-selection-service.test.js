"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  selectCompanyProfileRecords
} = require("../shared-company/company-profile-record-selection-service.js");

test("company profile record selection is recent-first, scoped, and limit-aware", () => {
  const records = [
    { id: "company_1", updatedAt: "2026-07-01T00:00:00.000Z" },
    { id: "company_2", updatedAt: "2026-07-02T00:00:00.000Z" },
    { id: "company_3", updatedAt: "2026-07-03T00:00:00.000Z" }
  ];

  assert.deepEqual(
    selectCompanyProfileRecords(records, { limit: 2 }).map((item) => item.id),
    ["company_3", "company_2"]
  );
  assert.deepEqual(
    selectCompanyProfileRecords(records, { ids: ["company_1"] }).map((item) => item.id),
    ["company_1"]
  );
});

test("company profile record selection resolves timestamp ties by stable record id", () => {
  const updatedAt = "2026-07-15T19:12:13.969Z";
  const records = [
    { id: "company_c", title: "Alpha", updatedAt },
    { id: "company_a", title: "Zulu", updatedAt },
    { id: "company_b", title: "Beta", updatedAt }
  ];

  assert.deepEqual(
    selectCompanyProfileRecords(records, { limit: 2 }).map((item) => item.id),
    ["company_a", "company_b"]
  );
});
