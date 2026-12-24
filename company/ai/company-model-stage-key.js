"use strict";

const { createHash } = require("node:crypto");

function buildCompanyModelStageKey(prefix, input) {
  const digest = createHash("sha256").update(JSON.stringify(input)).digest("hex").slice(0, 20);
  return `${String(prefix || "model").trim() || "model"}:${digest}`;
}

module.exports = { buildCompanyModelStageKey };
