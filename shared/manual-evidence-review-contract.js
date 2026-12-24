"use strict";
const { createHash } = require("node:crypto");
const { stableSerialize } = require("./derived-artifact-model.js");
function manualEvidenceReviewSnapshotHash(row) {
  const { observed_at: _observedAt, ...snapshot } = row;
  return createHash("sha256").update(stableSerialize(JSON.parse(JSON.stringify(snapshot)))).digest("hex");
}
module.exports = { manualEvidenceReviewSnapshotHash };
