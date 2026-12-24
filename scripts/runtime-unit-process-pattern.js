"use strict";

const { validateRuntimeEntrypoint } = require("./runtime-unit-startup-validator.js");

function buildRuntimeEntrypointProcessPattern({ entrypoint, expectedOwner = "" } = {}) {
  const resolved = validateRuntimeEntrypoint({ entrypoint, expectedOwner });
  return Object.freeze({
    ...resolved,
    pattern: `node .*${escapeExtendedRegex(resolved.entrypoint)}`
  });
}

function escapeExtendedRegex(value) {
  return String(value || "").replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

module.exports = { buildRuntimeEntrypointProcessPattern };
