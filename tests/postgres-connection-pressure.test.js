"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { insertRadarCandidateWithClient } = require("../storage/postgres/radar/postgres-financing-radar-state-projection.js");
const { createPostgresRadarStore } = require("../storage/postgres/postgres-radar-store.js");
const { createPostgresUsCompanyRadarStore } = require("../storage/postgres/postgres-us-company-radar-store.js");

test("core postgres schema includes indexes for hot status and audit queries", () => {
  const schema = readFileSync(path.join(__dirname, "..", "sql/postgres-wiki-core.sql"), "utf8");

  assert.match(schema, /wiki_jobs_updated_id_idx/);
  assert.match(schema, /wiki_audit_events_type_at_id_idx/);
  assert.match(schema, /wiki_financing_radar_candidates_sort_updated_idx/);
  assert.match(schema, /wiki_entries_type_title_idx/);
  assert.match(schema, /wiki_entries_company_aliases_gin_idx/);
  assert.match(schema, /wiki_entries_aliases_gin_idx/);
});

test("postgres radar status materializes company names once instead of rescanning entry JSON per candidate", async () => {
  const queries = [];
  const store = createPostgresRadarStore({
    getPool: async () => ({}),
    ensureSchema: async () => true,
    readAppStateValues: async () => ({ financingRadar: {} }),
    readCompanyEntryRefs: async () => [],
    query: async (sql) => {
      queries.push(sql);
      if (/COUNT\(\*\)::int AS total FROM wiki_financing_radar_candidates/.test(sql)) {
        return { rows: [{ total: 1 }] };
      }
      if (/COUNT\(\*\)::int AS total FROM wiki_financing_radar_runs/.test(sql)) {
        return { rows: [{ total: 0 }] };
      }
      if (/total_candidates/.test(sql)) {
        return { rows: [{ total_candidates: 0 }] };
      }
      return { rows: [] };
    }
  });

  await store.readFinancingRadarStatusState();

  const statusQueries = queries.filter((sql) => (
    /FROM wiki_financing_radar_candidates candidate/.test(sql) && /existing_company_names AS MATERIALIZED/.test(sql)
  ));
  assert.equal(statusQueries.length, 2);
  for (const sql of statusQueries) {
    assert.equal((sql.match(/NOT EXISTS/g) || []).length, 0);
    assert.match(sql, /WITH existing_company_names AS MATERIALIZED/);
    assert.match(sql, /SELECT title AS company_name/);
    assert.match(sql, /entry\.data->'companyAliases'/);
    assert.match(sql, /entry\.data->'aliases'/);
    assert.match(sql, /jsonb_array_elements_text\(\s+CASE/);
    assert.match(sql, /candidate\.company_name NOT IN/);
    assert.match(sql, /WHERE existing\.company_name IS NOT NULL/);
    assert.doesNotMatch(sql, /\? candidate\.company_name/);
  }
});

test("postgres radar candidate patches one row without replacing the candidate collection", async () => {
  const queries = [];
  const store = createPostgresRadarStore({
    stableHash: () => "fallback",
    dateOrNull: (value) => value,
    query: async (sql, params) => {
      queries.push({ sql, params });
      return {
        rows: [{
          data: {
            companyName: "测试公司",
            sourceUrl: "https://example.com/funding",
            autoIngestStatus: "failed"
          }
        }]
      };
    }
  });

  const result = await store.patchFinancingRadarCandidate({
    companyName: "测试公司",
    sourceUrl: "https://example.com/funding"
  }, {
    autoIngestStatus: "failed",
    workflow: { stage: "terminal_failed" },
    updatedAt: "2026-08-01T08:00:00.000Z"
  });

  assert.equal(result.autoIngestStatus, "failed");
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /UPDATE wiki_financing_radar_candidates/);
  assert.doesNotMatch(queries[0].sql, /DELETE|INSERT/);
  assert.match(queries[0].sql, /lease_id = \$5 AND version = \$6::bigint/);
  assert.equal(queries[0].params[0], "https://example.com/funding");
  assert.equal(JSON.parse(queries[0].params[1]).workflow.stage, "terminal_failed");
  assert.equal(queries[0].params[4], "");
  assert.equal(queries[0].params[5], -1);
  assert.match(queries[0].sql, /\(data - 'storageKey'\) = \(\$7::jsonb - 'storageKey'\)/);
  assert.match(queries[0].sql, /lease_id = \$5 AND version = \$6::bigint AND lease_expires_at > now\(\)/);
  assert.match(queries[0].sql, /\(lease_id = '' OR lease_expires_at IS NULL OR lease_expires_at <= now\(\)\)\s+AND \(data - 'storageKey'\)/);
  assert.match(queries[0].sql, /COALESCE\(data->>'autoIngestJobId', ''\) = \$8/);
  assert.match(queries[0].sql, /COALESCE\(data->>'autoIngestEntryId', ''\) <> ''/);
  assert.doesNotMatch(queries[0].sql, /COALESCE\(NULLIF\(data->>'entryId'/);
  assert.deepEqual(JSON.parse(queries[0].params[6]), {
    companyName: "测试公司", sourceUrl: "https://example.com/funding"
  });
  assert.equal(queries[0].params[7], "");
});

test("postgres radar candidate patch carries the current work owner guard", async () => {
  const queries = [];
  const store = createPostgresRadarStore({
    stableHash: () => "fallback",
    dateOrNull: (value) => value,
    query: async (sql, params) => {
      queries.push({ sql, params });
      return { rows: [{ data: { id: "candidate_1", autoIngestStatus: "running" } }] };
    }
  });

  await store.patchFinancingRadarCandidate({
    id: "candidate_1",
    workflowWork: { leaseId: "lease_1", version: 4 }
  }, {
    autoIngestStatus: "running",
    workflow: { updatedAt: "2026-08-01T08:01:00.000Z" }
  });

  assert.equal(queries[0].params[4], "lease_1");
  assert.equal(queries[0].params[5], 4);
  assert.match(queries[0].sql, /updated_at = GREATEST\(updated_at, \$3::timestamptz\)/);
  assert.match(queries[0].sql, /\(lease_id = \$5 AND version = \$6::bigint AND lease_expires_at > now\(\)\)\s+OR/);
  assert.match(queries[0].sql, /AND \(\s+\(lease_id = \$5 AND version = \$6::bigint AND lease_expires_at > now\(\)\)\s+OR \(\s+NOT \(workflow_outcome = 'published'/);
});

test("postgres radar candidate insertion preserves terminal projection without overwriting conflicts", async () => {
  const queries = [];
  const client = {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      return { rows: [] };
    }
  };
  const options = {
    stableHash: () => "fallback",
    dateOrNull: value => value ? new Date(value).toISOString() : null
  };

  await insertRadarCandidateWithClient(client, {
      id: "candidate_1",
      companyName: "终态公司",
      updatedAt: "2026-07-31T08:00:00.000Z",
      workflow: {
        stage: "terminal_failed",
        outcome: "failed",
        nextAction: "",
        updatedAt: "2026-08-01T08:00:00.000Z"
      }
    }, 0, options);

  const upsert = queries.find(({ sql }) => /INSERT INTO wiki_financing_radar_candidates/.test(sql));
  assert.ok(upsert);
  assert.equal(upsert.params[9], "");
  assert.equal(upsert.params[11], "2026-08-01T08:00:00.000Z");
  assert.match(upsert.sql, /ON CONFLICT \(candidate_key\) DO NOTHING/);
  assert.equal(createPostgresRadarStore({}).writeFinancingRadarState, undefined);
});

test("postgres US radar status query reads paged rows and metrics", async () => {
  const queries = [];
  const store = createPostgresUsCompanyRadarStore({
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (/wiki_us_company_config/.test(sql)) return { rows: [{ value: { config: { enabled: "1" } } }] };
      if (/FROM wiki_us_company_radar_candidates/.test(sql) && /LIMIT \$1/.test(sql)) {
        assert.deepEqual(params, [2]);
        return { rows: [{ data: { id: "candidate_1", status: "discovered" } }] };
      }
      if (/FROM wiki_us_company_radar_runs/.test(sql) && /LIMIT \$1/.test(sql)) {
        assert.deepEqual(params, [1]);
        return { rows: [{ data: { id: "run_1" } }] };
      }
      if (/COUNT\(\*\)::int AS total_candidates/.test(sql)) {
        return { rows: [{ total_candidates: 7, published: 2, linked: 1, archived: 1, discovered: 3 }] };
      }
      if (/COUNT\(\*\)::int AS total_runs/.test(sql)) return { rows: [{ total_runs: 5 }] };
      return { rows: [] };
    }
  });

  const result = await store.readUsCompanyRadarStatusState({ candidateLimit: 2, runLimit: 1 });

  assert.equal(result.usCompanyRadarStatusPrecomputed, true);
  assert.equal(result.usCompanyRadar.candidates.length, 1);
  assert.equal(result.usCompanyRadar.runs.length, 1);
  assert.equal(result.usCompanyRadarMetrics.totalCandidates, 7);
  assert.equal(result.usCompanyRadarMetrics.active, 3);
  assert.equal(result.usCompanyRadarPage.runs.total, 5);
  assert.equal(queries.some(({ sql }) => /SELECT data FROM wiki_us_company_radar_candidates ORDER BY/.test(sql) && !/LIMIT/.test(sql)), false);
  const metricsQuery = queries.find(({ sql }) => /COUNT\(\*\)::int AS total_candidates/.test(sql))?.sql || "";
  assert.match(metricsQuery, /AS is_active/);
  assert.match(metricsQuery, /data->>'matchStatus'.*= 'linked_existing'/);
  assert.match(metricsQuery, /WHERE is_active\s+AND COALESCE\(data #>> '\{automationDecision,missing\}'/);
  assert.match(metricsQuery, /WHERE is_active\s+AND data->>'enrichmentStatus' = 'running'/);
});

test("postgres US radar operation reader only queries recent runs", async () => {
  const queries = [];
  const store = createPostgresUsCompanyRadarStore({
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      return { rows: [{ data: { id: "run_1", status: "succeeded" } }] };
    }
  });

  const result = await store.readRecentUsCompanyRadarRuns(12);

  assert.deepEqual(result, {
    runs: [{ id: "run_1", status: "succeeded" }]
  });
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].params, [12]);
  assert.match(queries[0].sql, /FROM wiki_us_company_radar_runs/);
  assert.doesNotMatch(queries[0].sql, /wiki_us_company_radar_candidates|COUNT\(\*\)/);
});
