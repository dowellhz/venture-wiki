"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { suppressDeletedEntryCandidatesWithClient } = require("../storage/postgres/radar/postgres-radar-entry-deletion-store.js");
const { suppressRadarCandidatesForDeletedEntry } = require("../radar-company/auto-ingest-suppression.js");

function fixture(status = "completed") {
  const queries = [];
  const candidate = { companyName: "公司", sourceUrl: "https://example.com/company", entryId: "entry", autoIngestEntryId: "entry",
    autoIngestJobId: "job", autoIngestStatus: "succeeded", autoIngestDraftId: "retained", autoIngestAttempts: 2 };
  const client = { query: async (sql, params = []) => {
    queries.push({ sql, params });
    if (sql.startsWith("SELECT value")) return { rows: [{ value: { setting: "keep" } }] };
    if (sql.startsWith("SELECT candidate_key")) return { rows: [{ candidate_key: "stable", data: candidate }] };
    if (sql.startsWith("SELECT id, status")) return { rows: [{ id: "job", status }] };
    return { rows: [] };
  } };
  return { client, queries };
}

test("entry deletion suppresses only linked records and preserves drafts and prior task identity", async () => {
  const f = fixture();
  const result = await suppressDeletedEntryCandidatesWithClient(f.client, { id: "entry" }, {
    prepareSuppression: suppressRadarCandidatesForDeletedEntry, now: "2026-09-28T00:00:00Z", reason: "wrong entity"
  });
  assert.equal(result.changed, 1);
  const saved = JSON.parse(f.queries.find(q => q.sql.startsWith("UPDATE wiki_financing_radar_candidates")).params[7]);
  assert.equal(saved.workflow.outcome, "archived");
  assert.equal(saved.autoIngestSuppression.previousJobId, "job");
  assert.equal(saved.autoIngestDraftId, "retained");
  assert.equal(saved.autoIngestAttempts, 2);
  const metadata = JSON.parse(f.queries.at(-1).params[1]);
  assert.equal(metadata.setting, "keep");
  assert.equal(metadata.autoIngestSuppressions["https://example.com/company"].entryId, "entry");
  assert.equal(metadata.autoIngestSuppressions["https://example.com/company"].previousJobId, "job");
});

test("entry deletion rejects active bindings before changing candidates", async () => {
  const f = fixture("running");
  await assert.rejects(suppressDeletedEntryCandidatesWithClient(f.client, { id: "entry" }, {
    prepareSuppression: suppressRadarCandidatesForDeletedEntry
  }), { code: "RADAR_CANDIDATE_JOB_ACTIVE" });
  assert.equal(f.queries.some(q => q.sql.startsWith("UPDATE wiki_financing_radar_candidates")), false);
});
