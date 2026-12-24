"use strict";
const path = require("node:path");
const { Result } = require("../../shared/result.js");
const { MATERIAL_ARCHIVE_DEFAULT_LIMITS } = require("../../shared/resource-limit-contracts.js");
const { readArchiveBytes } = require("./material-archive-snapshot.js");

async function readMaterialArchiveManifest(archivePath, { readBytes = readArchiveBytes, maxBytes = MATERIAL_ARCHIVE_DEFAULT_LIMITS.manifestBytes } = {}) {
  let bytes;
  try {
    bytes = await readBytes(path.join(archivePath, "manifest.json"), maxBytes);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return Result.ok({ valid: false, value: {} });
    return Result.fail(error, { code: "MATERIAL_ARCHIVE_MANIFEST_UNAVAILABLE" });
  }
  try { return Result.ok({ valid: true, value: JSON.parse(bytes.toString("utf8")) }); }
  catch { return Result.ok({ valid: false, value: {} }); }
}
module.exports = { readMaterialArchiveManifest };
