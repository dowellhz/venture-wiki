"use strict";

const RADAR_SOURCE_REF = /^financing-radar-sources\/[a-f0-9]{24}-[a-f0-9]{64}\.txt$/;

function collectFinancingSourceReferences(value, references = new Set(), seen = new Set()) {
  if (typeof value === "string") {
    const ref = normalizeRef(value);
    if (RADAR_SOURCE_REF.test(ref)) references.add(ref);
    return references;
  }
  if (!value || typeof value !== "object" || seen.has(value)) return references;
  seen.add(value);
  for (const child of Array.isArray(value) ? value : Object.values(value)) {
    collectFinancingSourceReferences(child, references, seen);
  }
  return references;
}

function normalizeFinancingSourceRef(value) {
  const ref = normalizeRef(value);
  if (!RADAR_SOURCE_REF.test(ref)) {
    throw Object.assign(new Error("Invalid financing source reference"), {
      code: "RADAR_SOURCE_REF_INVALID"
    });
  }
  return ref;
}

function normalizeRef(value) {
  return String(value || "").replace(/\\/g, "/").replace(/^\/+/, "");
}

module.exports = {
  collectFinancingSourceReferences,
  normalizeFinancingSourceRef
};
