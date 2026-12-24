"use strict";

const {
  independentPublisherKey
} = require("./company-evidence-independence.js");

const PRIMARY_TRUSTS = new Set(["uploaded_primary", "official_page"]);
const STRONG_TRUSTS = new Set(["uploaded_primary", "official_page", "media_database"]);
const STANDARD_RE = /\b(?:ISO(?:\/IEC)?|IEC|MIL-STD|SAE|GB\/T|ASTM)\s*[A-Z0-9.-]+/gi;
const CERTIFICATION_RE = /(?:通过|获得|符合|满足)[^。！？!?；;\n]{0,36}(?:认证|标准|规范)/g;
const MEASUREMENT_RE = /[+-]?\d+(?:\.\d+)?\s*(?:%|℃|°C|MHz|GHz|kHz|Hz|psi|bar|kPa|MPa|Pa|nm|μm|mm|cm|kg|mg|mA|mV|kW|W|V|g)\b/gi;

function collectWeakPreciseClaimFields(fields = []) {
  return (Array.isArray(fields) ? fields : []).filter((field) => (
    hasPrecisionSensitiveClaim(field.value)
      && !hasStrongPrecisionEvidence(field.sourceRefs)
  ));
}

function hasPrecisionSensitiveClaim(value = "") {
  const text = clean(value);
  if (!text) return false;
  const standards = matches(text, STANDARD_RE);
  const certifications = matches(text, CERTIFICATION_RE);
  const measurements = matches(text, MEASUREMENT_RE);
  return standards.length > 0 || certifications.length > 0 || measurements.length >= 2;
}

function hasStrongPrecisionEvidence(sourceRefs = []) {
  const refs = (Array.isArray(sourceRefs) ? sourceRefs : [])
    .filter((ref) => ref?.sourceTrust !== "current_snapshot");
  if (refs.some((ref) => PRIMARY_TRUSTS.has(ref.sourceTrust))) return true;
  const publishers = new Set(
    refs
      .filter((ref) => STRONG_TRUSTS.has(ref.sourceTrust))
      .map(independentPublisherKey)
  );
  return publishers.size >= 2;
}

function matches(text, pattern) {
  return Array.from(text.matchAll(new RegExp(pattern.source, pattern.flags)));
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  collectWeakPreciseClaimFields,
  hasPrecisionSensitiveClaim,
  hasStrongPrecisionEvidence
};
