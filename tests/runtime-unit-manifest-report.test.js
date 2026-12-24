"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { PRODUCTION_RUNTIME_UNITS } = require("../core/production-runtime-units.js");
const {
  formatRuntimeUnitAsBuilt,
  replaceRuntimeUnitAsBuilt
} = require("../scripts/runtime-unit-manifest-report.js");

test("runtime deployment As-built table is generated from the production catalog", () => {
  const document = fs.readFileSync(path.resolve(__dirname, "../docs/architecture/runtime-unit-deployment-manifest.md"), "utf8");
  const generated = formatRuntimeUnitAsBuilt(PRODUCTION_RUNTIME_UNITS);
  assert.equal(replaceRuntimeUnitAsBuilt(document, generated), document);
  assert.equal((generated.match(/^\| [a-z]/gm) || []).length, 6);
});

test("runtime As-built replacement fails closed without both markers", () => {
  assert.throws(() => replaceRuntimeUnitAsBuilt("missing", "generated"), /markers are missing/);
});
