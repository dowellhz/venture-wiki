"use strict";
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../../shared/derived-artifact-model.js");

function describeArchiveBytes(value) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, "utf8");
  return { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}
function archiveManifestDigest(manifest) {
  const { archiveContentHash: _digest, ...content } = manifest;
  return describeArchiveBytes(stableSerialize(JSON.parse(JSON.stringify(content)))).sha256;
}
module.exports = { describeArchiveBytes, archiveManifestDigest };
