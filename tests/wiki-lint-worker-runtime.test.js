const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const workerRuntimePath = path.join(__dirname, "../scripts/wiki-lint-worker-runtime.js");
const ingestWorkerDepsPath = path.join(__dirname, "../scripts/ingest-worker-service-composition.js");
const serverApplicationServicesPath = path.join(__dirname, "../server/server-application-services.js");

test("wiki lint worker runtime injects targeted postgres lint state access", () => {
  const source = fs.readFileSync(workerRuntimePath, "utf8");
  assert.match(source, /readLintScanState:\s*postgresWikiStore\.readLintScanState/);
  assert.match(source, /writeLintState:\s*postgresWikiStore\.writeLintState/);
  assert.match(source, /commitLintRepairTargets:\s*postgresWikiStore\.commitLintRepairTargets/);
  assert.match(source, /readLintApplyState:\s*postgresWikiStore\.readLintState/);
  assert.doesNotMatch(source, /readLintApplyTarget:\s*postgresWikiStore\.readLintState/);
  assert.match(source, /financing-radar-auto-ingest\.lock/);
});

test("all postgres wiki lint runtimes require targeted run persistence", () => {
  const workerSource = fs.readFileSync(workerRuntimePath, "utf8");
  const ingestSource = fs.readFileSync(ingestWorkerDepsPath, "utf8");
  const serverSource = fs.readFileSync(serverApplicationServicesPath, "utf8");

  assert.match(workerSource, /requireTargetedRunPersistence:\s*Boolean\(postgresWikiStore\.isEnabled/);
  assert.match(ingestSource, /\.\.\.lintStateAccess/);
  assert.match(serverSource, /commitLintRepairTargets:\s*stateAccess\.commitLintRepairTargets/);
  assert.match(serverSource, /requireTargetedRunPersistence:\s*stateAccess\.isPostgresStorageEnabled\(\)/);
  assert.match(workerSource, /readState:\s*postgresWikiStore\.isEnabled\?\.\(\)\s*\?\s*null\s*:\s*readState/);
  assert.match(ingestSource, /writeState:\s*postgresWikiStore\.isEnabled\?\.\(\)\s*\?\s*null\s*:\s*writeState/);
  assert.match(serverSource, /readState:\s*stateAccess\.isPostgresStorageEnabled\(\)\s*\?\s*null\s*:\s*stateAccess\.readState/);
});
