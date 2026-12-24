"use strict";
const {
  OFFICE_PACKAGE_DEFAULT_LIMITS,
  normalizeOfficePackageLimits
} = require("../resource-limit-contracts.js");
const SETTINGS = {
  inputBytes: ["OFFICE_PACKAGE_INPUT_MAX_BYTES", 128 * 1024 * 1024],
  entries: ["OFFICE_PACKAGE_MAX_ENTRIES", 10000],
  entryBytes: ["OFFICE_PACKAGE_ENTRY_MAX_BYTES", 64 * 1024 * 1024],
  totalBytes: ["OFFICE_PACKAGE_TOTAL_MAX_BYTES", 128 * 1024 * 1024]
};
function getOfficePackageLimits(env = process.env) {
  return normalizeOfficePackageLimits(Object.fromEntries(Object.entries(SETTINGS).map(([field, [key]]) => {
    const raw = env[key];
    return [field, raw === undefined || String(raw).trim() === "" ? undefined : Number(raw)];
  })));
}
module.exports = { OFFICE_PACKAGE_DEFAULT_LIMITS, normalizeOfficePackageLimits, getOfficePackageLimits };
