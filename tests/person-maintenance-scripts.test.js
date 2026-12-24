"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

for (const file of ["backfill-person-quality.mjs", "rerun-person-ceo-ingest.mjs"]) {
  test(`${file} defaults to dry-run and uses conditional Postgres maintenance commands`, async () => {
    const source = await readFile(path.join(__dirname, "../scripts/person", file), "utf8");
    assert.match(source, /execute:\s*false/);
    assert.match(source, /--execute requires an exact --expected-commit/);
    assert.match(source, /limit:\s*100/);
    assert.match(source, /--limit must be an integer from 1 to 200/);
    assert.match(source, /readPersonMaintenanceState/);
    assert.match(source, /commitPersonMaintenanceBatch/);
    assert.match(source, /verifyDeploymentWriteTarget/);
    assert.doesNotMatch(source, /\.readState\s*\(/);
    assert.doesNotMatch(source, /\.writeState\s*\(/);
    assert.doesNotMatch(source, /\.writeJobs\s*\(/);
  });
}
