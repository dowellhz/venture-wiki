"use strict";
const assert = require("node:assert/strict");
const { createPostgresRadarStore } = require("../../storage/postgres/postgres-radar-store.js");
const { buildFinancingRadarHealth } = require("../../radar-company/financing-radar-health-service.js");
const { writeStdout } = require("../../shared/cli-output.js");

async function verifyRadarHealthMetrics({ query }) {
  const store = createPostgresRadarStore({ query });
  const before = await store.readFinancingRadarStatusMetrics();
  const fixtures = [
    ["failed", "", "新公司，待入库", { workflow: { outcome: "failed" } }],
    ["", "failed", "新公司，待入库", {}],
    ["failed", "", "新公司，待入库", {}],
    ...["published", "archived", "blocked"].map(outcome => [outcome, "failed", "", { workflow: { outcome } }]),
    ["failed", "failed", "已归档", {}]
  ];
  for (const [index, [outcome, autoStatus, status, data]] of fixtures.entries()) {
    await query(`INSERT INTO wiki_financing_radar_candidates
      (candidate_key, status, auto_ingest_status, workflow_outcome, updated_at, data)
      VALUES ($1,$2,$3,$4,clock_timestamp()-interval '1 year',$5::jsonb)`,
    [`health-metrics-${index}`, status, autoStatus, outcome, JSON.stringify(data)]);
  }
  const after = await store.readFinancingRadarStatusMetrics();
  assert.equal(after.unresolvedTerminalFailures, before.unresolvedTerminalFailures + 3);
  assert.equal(after.recentAutoIngestFailed, before.recentAutoIngestFailed);
  assert.equal(buildFinancingRadarHealth(after, { status: "succeeded" }, { enabled: "0" }).status, "degraded");
  await query(`UPDATE wiki_financing_radar_candidates SET workflow_outcome='archived', status='已归档',
    data=jsonb_set(data,'{workflow}','{"outcome":"archived"}'::jsonb) WHERE candidate_key LIKE 'health-metrics-%'`);
  assert.equal((await store.readFinancingRadarStatusMetrics()).unresolvedTerminalFailures, before.unresolvedTerminalFailures);
  writeStdout("PASS radar health keeps old unresolved failures visible and excludes resolved or blocked candidates");
  const baseline = (await store.readFinancingRadarStatusMetrics()).artifacts;
  await query(`INSERT INTO wiki_entries (id,entry_type,status) VALUES
    ('artifact-company','公司','已发布'), ('artifact-person','人物','已发布'),
    ('artifact-unpublished','公司','草稿')`);
  await query("INSERT INTO wiki_drafts (id,status) VALUES ('artifact-draft','blocked')");
  const candidates = [
    { workflow: { outcome: "failed" }, autoIngestDraftId: "artifact-draft" },
    { workflow: { outcome: "published" }, entryId: "artifact-company", autoIngestEntryId: "artifact-company" },
    { workflow: { outcome: "published" }, entryId: "artifact-person", autoIngestDraftId: "missing" },
    { workflow: { outcome: "published" }, entryId: "artifact-unpublished" },
    { workflow: { outcome: "published" } },
    { workflow: { outcome: "failed" }, entryId: "missing", autoIngestEntryId: " artifact-company " },
    { entryId: "missing", autoIngestDraftId: "   " }
  ];
  for (const [index, data] of candidates.entries()) {
    await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data) VALUES ($1,$2::jsonb)",
      [`artifact-candidate-${index}`, JSON.stringify(data)]);
  }
  const actual = (await store.readFinancingRadarStatusMetrics()).artifacts;
  const expected = { candidatesWithDraftRecord: 1, missingDraftReferences: 1,
    candidatesWithPublishedCompany: 2, unverifiedCompanyReferences: 3,
    publishedWithoutLinkedCompany: 3, failedWithDraftRecord: 1 };
  for (const [key, delta] of Object.entries(expected)) assert.equal(actual[key], baseline[key] + delta, key);
  assert.ok(actual.observedAt);
  // Removing a linked artifact must be visible even when the candidate status is unchanged.
  await query("DELETE FROM wiki_drafts WHERE id='artifact-draft'");
  const removed = (await store.readFinancingRadarStatusMetrics()).artifacts;
  assert.equal(removed.candidatesWithDraftRecord, actual.candidatesWithDraftRecord - 1);
  assert.equal(removed.missingDraftReferences, actual.missingDraftReferences + 1);
  writeStdout("PASS artifact metrics distinguish linked records from status labels, missing references and non-company entries");

}

module.exports = { verifyRadarHealthMetrics };
