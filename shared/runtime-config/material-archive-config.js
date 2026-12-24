"use strict";
const {
  MATERIAL_ARCHIVE_DEFAULT_LIMITS,
  normalizeMaterialArchiveLimits
} = require("../resource-limit-contracts.js");
const SETTINGS = {
  manifestBytes: ["MATERIAL_ARCHIVE_MANIFEST_MAX_BYTES", 128 * 1024 * 1024],
  files: ["MATERIAL_ARCHIVE_MAX_FILES", 100000],
  fileBytes: ["MATERIAL_ARCHIVE_FILE_MAX_BYTES", 128 * 1024 * 1024],
  totalBytes: ["MATERIAL_ARCHIVE_TOTAL_MAX_BYTES", 128 * 1024 * 1024]
};
function getMaterialArchiveLimits(env = process.env) {
  return normalizeMaterialArchiveLimits(Object.fromEntries(Object.entries(SETTINGS).map(([field, [key]]) => {
    const raw = env[key];
    return [field, raw === undefined || String(raw).trim() === "" ? undefined : Number(raw)];
  })));
}
module.exports = { getMaterialArchiveLimits, MATERIAL_ARCHIVE_DEFAULT_LIMITS, normalizeMaterialArchiveLimits };
