"use strict";
const {
  DOCUMENT_INPUT_DEFAULT_MAX_BYTES,
  normalizeDocumentInputMaxBytes
} = require("../resource-limit-contracts.js");
function getDocumentInputMaxBytes(env = process.env) {
  const raw = env.DOCUMENT_INPUT_MAX_BYTES;
  return normalizeDocumentInputMaxBytes(raw === undefined || String(raw).trim() === "" ? undefined : Number(raw));
}
module.exports = { DOCUMENT_INPUT_DEFAULT_MAX_BYTES, normalizeDocumentInputMaxBytes, getDocumentInputMaxBytes };
