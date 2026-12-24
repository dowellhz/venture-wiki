"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { linkPublishedRadarCandidatesWithClient } = require("../storage/postgres/radar/postgres-radar-publication-link-store.js");
const { prepareFinancingPublicationLinks } = require("../radar-company/financing-publication-link.js");

function fixture({ active = false, changed = false } = {}) {
  const queries = [];
  const client = { query: async (sql, params) => {
    queries.push({ sql, params });
    if (sql.startsWith("SELECT clock_timestamp")) return { rows: [{ at: "2026-09-29T00:00:00Z" }] };
    if (sql.startsWith("SELECT id, payload")) return { rows: [{ id: "job", payload: { origin: "financing_radar" } }] };
    if (sql.startsWith("SELECT candidate_key")) return { rows: [{ candidate_key: "candidate", data: {
      autoIngestJobId: changed ? "new" : "job", autoIngestDraftId: "draft", autoIngestAttempts: 2
    } }] };
    if (sql.startsWith("SELECT id FROM wiki_jobs")) return { rows: active ? [{ id: "job" }] : [] };
    return { rows: [] };
  } };
  return { client, queries };
}
const input = { draftId: "draft", entry: { id: "merged", type: "公司", title: "公司" }, prepareLinks: prepareFinancingPublicationLinks };

test("publication locks candidate and writes published projection without resetting budget or notification", async () => {
  const f = fixture();
  assert.equal((await linkPublishedRadarCandidatesWithClient(f.client, { ...input, executionLease: { jobId: "job" } })).linked, 1);
  assert.match(f.queries[1].sql, /ORDER BY candidate_key FOR UPDATE/);
  const patch = JSON.parse(f.queries.at(-1).params[1]);
  assert.equal(patch.entryId, "merged");
  assert.equal(patch.workflow.outcome, "published");
  assert.equal(patch.autoIngestAt, "2026-09-29T00:00:00.000Z");
  assert.match(f.queries.at(-1).sql, /version=version\+1/);
  assert.doesNotMatch(f.queries.at(-1).sql, /autoIngestAttempts|feishuNotifiedAt/);
});

test("manual approval cannot bypass an active job and stale execution cannot link", async () => {
  for (const [options, executionLease, code] of [
    [{ active: true }, null, "RADAR_CANDIDATE_JOB_ACTIVE"],
    [{ changed: true }, { jobId: "job" }, "RADAR_PUBLICATION_BINDING_CHANGED"]
  ]) {
    const f = fixture(options);
    assert.equal((await linkPublishedRadarCandidatesWithClient(f.client, { ...input, executionLease })).code, code);
    assert.equal(f.queries.some(q => q.sql.startsWith("UPDATE")), false);
  }
});
