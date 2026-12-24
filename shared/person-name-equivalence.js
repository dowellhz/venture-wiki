"use strict";

const ENGLISH_HONORIFIC_PREFIX = /^(?:(?:dr|doctor|prof|professor|mr|mrs|ms|miss|sir|dame)\.?\s+)+/i;
const CHINESE_HONORIFIC_PREFIX = /^(?:(?:博士|教授|院士|先生|女士)\s*)+/;
const ENGLISH_CREDENTIAL_SUFFIX = /(?:\s*,?\s+(?:ph\.?d|m\.?d)\.?)$/i;
const CHINESE_HONORIFIC_SUFFIX = /(?:博士|教授|院士|先生|女士)$/;

function personNamesEquivalent(left, right) {
  const normalizedLeft = normalizePersonNameIdentity(left);
  const normalizedRight = normalizePersonNameIdentity(right);
  return Boolean(normalizedLeft && normalizedRight && normalizedLeft === normalizedRight);
}

function normalizePersonNameIdentity(value = "") {
  return stripPersonHonorifics(String(value || "").normalize("NFKC").trim())
    .replace(/[·.\s'’\-]/g, "")
    .toLowerCase();
}

function stripPersonHonorifics(value = "") {
  let result = String(value || "").trim();
  let previous = "";
  while (result && result !== previous) {
    previous = result;
    result = result
      .replace(ENGLISH_HONORIFIC_PREFIX, "")
      .replace(CHINESE_HONORIFIC_PREFIX, "")
      .replace(ENGLISH_CREDENTIAL_SUFFIX, "")
      .replace(CHINESE_HONORIFIC_SUFFIX, "")
      .trim();
  }
  return result;
}

module.exports = {
  normalizePersonNameIdentity,
  personNamesEquivalent,
  stripPersonHonorifics
};
