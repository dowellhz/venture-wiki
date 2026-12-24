"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { getDocumentInputMaxBytes } = require("../shared/runtime-config.js");
test("document input cap is centrally configured and always bounded", () => {
  assert.equal(getDocumentInputMaxBytes({}), 64 * 1024 * 1024);
  assert.equal(getDocumentInputMaxBytes({DOCUMENT_INPUT_MAX_BYTES: "8"}), 8);
  for (const value of ["0", "-1", "NaN", "1.2", String(128 * 1024 * 1024 + 1)]) assert.throws(() => getDocumentInputMaxBytes({DOCUMENT_INPUT_MAX_BYTES: value}));
});
