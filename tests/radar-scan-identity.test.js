"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { radarScanTaskId } = require("../shared/radar-scan-identity.js");
test("scan business identity is stable and rejects ambiguous job identifiers", () => {
  assert.equal(radarScanTaskId("scan_1"), "financing-radar-scan:v1:scan_1");
  for (const id of ["", null, undefined, " scan_1", 1]) assert.equal(radarScanTaskId(id), "");
});
