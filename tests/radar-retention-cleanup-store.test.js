const assert = require("node:assert/strict");
const test = require("node:test");

const { createRadarRetentionCleanupStore } = require("../storage/jobs/radar-retention-cleanup-store.js");

test("radar retention cleanup requires a query dependency", () => {
  assert.throws(() => createRadarRetentionCleanupStore(), /query is required/);
});

test("radar retention cleanup previews and deletes terminal radar rows", async () => {
  const calls = [];
  const store = createRadarRetentionCleanupStore({
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      if (/DELETE FROM wiki_financing_radar_candidates/.test(sql)) {
        return { rows: [{ candidate_key: "cn_old" }, { candidate_key: "cn_failed" }] };
      }
      if (/DELETE FROM wiki_us_company_radar_candidates/.test(sql)) {
        return { rows: [{ id: "us_old" }] };
      }
      if (/DELETE FROM wiki_financing_radar_runs/.test(sql) || /DELETE FROM wiki_us_company_radar_runs/.test(sql)) {
        return { rows: [{ id: "run_old" }] };
      }
      return { rows: [{ count: 3 }] };
    }
  });
  const options = {
    candidateMaxAgeMs: 30 * 24 * 60 * 60 * 1000,
    maxRuns: 50,
    nowMs: Date.parse("2026-07-12T00:00:00.000Z")
  };

  const preview = await store.readCleanupPreview(options);
  const cleanup = await store.cleanup(options);

  assert.equal(preview.financing.candidates, 3);
  assert.equal(preview.usCompany.runs, 3);
  assert.equal(cleanup.financing.candidates, 2);
  assert.equal(cleanup.usCompany.candidates, 1);
  assert.equal(calls.some(({ sql }) => /auto_ingest_status = 'succeeded'/.test(sql)), true);
  assert.equal(calls.some(({ sql }) => /COALESCE\(data->>'ingestStatus', ''\) NOT IN \('queued', 'running'\)/.test(sql)), true);
  assert.equal(calls.some(({ params }) => params[0] === "2026-06-12T00:00:00.000Z"), true);
  assert.equal(calls.some(({ params }) => params[0] === 50), true);
});

test("Chinese radar retention protects recoverable outputs, bindings and concurrent work", async () => {
  const statements = [];
  const store = createRadarRetentionCleanupStore({ query: async (sql, params) => {
    if (sql.includes("FROM wiki_financing_radar_candidates")) statements.push({ sql, params });
    return { rows: [] };
  } });
  await store.readCleanupPreview({ candidateMaxAgeMs: 86400000, nowMs: Date.parse("2099-01-01") });
  await store.cleanup({ candidateMaxAgeMs: 86400000, nowMs: Date.parse("2099-01-01") });
  for (const { sql, params } of statements) {
    assert.equal(params[0], 86400000);
    assert.match(sql, /updated_at < clock_timestamp\(\)/);
    assert.match(sql, /work_checkpoint = '\{\}'::jsonb/);
    assert.match(sql, /autoIngestDraftId/);
    assert.match(sql, /autoIngestSuppression/);
    assert.match(sql, /FROM wiki_jobs job/);
    assert.match(sql, /checkpoint.owner_id = candidate.candidate_key/);
    assert.match(sql, /checkpoint.status <> 'completed'/);
    assert.doesNotMatch(sql, /auto_ingest_status IN \('succeeded', 'failed'\)/);
  }
  assert.doesNotMatch(statements[0].sql, /FOR UPDATE/);
  assert.match(statements[1].sql, /LIMIT 1000 FOR UPDATE OF candidate SKIP LOCKED/);
  assert.match(statements[1].sql, /candidate.version = target.version AND candidate.data = target.data/);
});
