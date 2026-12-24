"use strict";
const { sourceRecordVersion } = require("../../shared/source-record-version.js");

// Index status is derived output; changing it must not invalidate its own source input.
function materialIndexSourceVersion(source = {}) {
  const { vectorIndex: _index, ...input } = source;
  return sourceRecordVersion(input);
}
module.exports = { materialIndexSourceVersion };
