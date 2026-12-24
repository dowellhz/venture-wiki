"use strict";
const { Result } = require("../../shared/result.js");
const { archiveManifestDigest } = require("./material-archive-integrity.js");
const { readMaterialArchiveManifest } = require("./material-archive-manifest-reader.js");
const { validateMaterialArchiveIdentity } = require("./material-archive-identity.js");
const { readMaterialArchiveSnapshot } = require("./material-archive-snapshot.js");
const { MATERIAL_ARCHIVE_DEFAULT_LIMITS } = require("../../shared/resource-limit-contracts.js");

function archiveInputRevision({ source, material, companyName, cleanedText }) {
  const { archivePath, archiveRevision, archiveContentHash, assets, vectorIndex, archiveWarnings, ...input } = source;
  return archiveManifestDigest({ version: 1, source: input, material, companyName, cleanedText });
}
function archiveSourceReceipt(source) {
  return Object.fromEntries(["id", "archivePath", "archiveRevision", "archiveContentHash", "assets", "vectorIndex", "archiveWarnings"]
    .filter(key => source[key] !== undefined).map(key => [key, structuredClone(source[key])]));
}
async function verifyPublishedMaterialArchive({ source, readPath = source?.archivePath, limits = MATERIAL_ARCHIVE_DEFAULT_LIMITS, readManifest = readMaterialArchiveManifest, readSnapshot = readMaterialArchiveSnapshot }) {
  if (!source?.id || !source.archivePath) return Result.fail("归档缺少可验证的持久化回执", { code: "ARCHIVE_RECEIPT_REQUIRED" });
  const manifest = await readManifest(readPath, { maxBytes: limits.manifestBytes });
  if (!manifest.ok) return manifest;
  if (!source.archiveContentHash && !manifest.value?.archiveContentHash) {
    return Result.fail("归档缺少可验证的持久化回执", { code: "ARCHIVE_RECEIPT_REQUIRED" });
  }
  const identity = validateMaterialArchiveIdentity({ source, manifest: manifest.value, archivePath: source.archivePath });
  if (!identity.ok) return identity;
  return readSnapshot({ archivePath: readPath, manifest: manifest.value, limits });
}
module.exports = { archiveInputRevision, archiveSourceReceipt, verifyPublishedMaterialArchive };
