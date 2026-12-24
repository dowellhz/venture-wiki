import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PRODUCTION_RUNTIME_UNITS } = require("../core/production-runtime-units.js");
const { formatRuntimeUnitAsBuilt, replaceRuntimeUnitAsBuilt } = require("./runtime-unit-manifest-report.js");
const documentPath = path.resolve("docs/architecture/runtime-unit-deployment-manifest.md");
const document = fs.readFileSync(documentPath, "utf8");
const generated = formatRuntimeUnitAsBuilt(PRODUCTION_RUNTIME_UNITS);
const expected = replaceRuntimeUnitAsBuilt(document, generated);

if (document !== expected) {
  process.stderr.write("runtime unit As-built documentation drifted from core/production-runtime-units.js\n");
  process.exitCode = 1;
} else {
  process.stdout.write(`Runtime manifest check passed: ${PRODUCTION_RUNTIME_UNITS.length} units.\n`);
}
