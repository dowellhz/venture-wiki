#!/usr/bin/env node

import fs from "node:fs/promises";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { createProductionRuntimeUnitCatalog } = require("../core/production-runtime-units.js");

export async function evaluateRuntimeUnitCompatibilityExit({ unitName, evidenceFile, fileSystem = fs } = {}) {
  const normalizedUnitName = String(unitName || "").trim();
  const normalizedEvidenceFile = String(evidenceFile || "").trim();
  if (!normalizedUnitName) throw new Error("runtime compatibility exit requires unitName");
  if (!normalizedEvidenceFile) throw new Error("runtime compatibility exit requires evidenceFile");
  const evidence = JSON.parse(await fileSystem.readFile(normalizedEvidenceFile, "utf8"));
  return createProductionRuntimeUnitCatalog().evaluateCompatibilityExit(normalizedUnitName, evidence);
}

function parseArgs(argv = []) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = String(argv[index] || "");
    if (!key.startsWith("--")) continue;
    values[key.slice(2)] = argv[index + 1] || "";
    index += 1;
  }
  return values;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const result = await evaluateRuntimeUnitCompatibilityExit({
      unitName: args.unit,
      evidenceFile: args.evidence
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`${error?.message || error}\n`);
    process.exitCode = 1;
  }
}
