"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { getOfficePackageLimits, normalizeOfficePackageLimits, OFFICE_PACKAGE_DEFAULT_LIMITS } = require("../shared/runtime-config.js");
test("Office package limits read explicit configuration and reject unsafe limits", () => {
  assert.deepEqual(getOfficePackageLimits({}), OFFICE_PACKAGE_DEFAULT_LIMITS);
  assert.equal(getOfficePackageLimits({ OFFICE_PACKAGE_MAX_ENTRIES: "12" }).entries, 12);
  for (const value of ["0", "-1", "1.5", "NaN", "10001"]) assert.throws(() => getOfficePackageLimits({ OFFICE_PACKAGE_MAX_ENTRIES: value }));
  assert.throws(() => normalizeOfficePackageLimits({ entryBytes: 20, totalBytes: 10 }));
});
