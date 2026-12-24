"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarScanArtifactStore } = require("../storage/postgres/radar/postgres-radar-scan-artifact-store.js");
const revision = "a".repeat(64);
function fixture({ owned = true, history = {}, same = false } = {}) {
  const calls = [];
  return { calls, store: createPostgresRadarScanArtifactStore({ withClient: action => action({ query: async sql => {
    calls.push(sql);
    if (sql.includes("execution_owner")) return { rows: owned ? [{ id: "scan" }] : [] };
    if (sql.includes("SELECT checkpoint")) return { rows: [{ checkpoint: { radarScanArtifacts: history }, same }] };
    if (sql.includes("UPDATE wiki_jobs")) return { rows: [{ checkpoint: {} }] };
    return { rows: [] };
  } }) }) };
}
test("scan artifacts require owned execution and immutable versioned writes", async () => {
  const execution = { jobId: "scan", leaseId: "lease" };
  const artifact = { candidates: [] };
  const f = fixture();
  assert.equal((await f.store.saveRadarScanArtifact(execution, { revision, artifact })).ok, true);
  assert.match(f.calls.find(sql => sql.includes("UPDATE wiki_jobs")), /lease_expires_at > clock_timestamp\(\)/);
  const lost = fixture({ owned: false });
  assert.equal((await lost.store.saveRadarScanArtifact(execution, { revision, artifact })).ok, false);
  assert.equal(lost.calls.some(sql => sql.includes("UPDATE wiki_jobs")), false);
  for (const same of [true, false]) {
    const existing = fixture({ history: { [revision]: artifact }, same });
    assert.equal((await existing.store.saveRadarScanArtifact(execution, { revision, artifact })).ok, same);
    assert.equal(existing.calls.some(sql => sql.includes("UPDATE wiki_jobs")), false);
  }
  assert.equal((await fixture({ history: { one: {}, two: {}, three: {} } }).store.saveRadarScanArtifact(execution, { revision, artifact })).ok, false);
});
