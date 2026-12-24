"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createUsCompanyHistoricalQualityAuditService
} = require("../us-company/historical-quality-audit-service.js");

test("historical US company audit reports duplicate identities without mutating records", () => {
  const records = [
    { id: "a", title: "Acme AI", website: "https://acme.example" },
    { id: "b", title: "Acme AI Inc.", website: "https://www.acme.example/about" },
    { id: "c", title: "Startup", website: "" }
  ];
  const snapshot = structuredClone(records);
  const report = createUsCompanyHistoricalQualityAuditService().audit(records);
  assert.equal(report.duplicateNames.length, 1);
  assert.equal(report.duplicateDomains.length, 1);
  assert.ok(report.findings.find((item) => item.companyId === "c"));
  assert.deepEqual(records, snapshot);
});
