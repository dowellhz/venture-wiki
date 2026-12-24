"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPostgresJobStore,
  upsertJobWithClient
} = require("../storage/postgres/postgres-job-store.js");

test("Postgres job store reads jobs only from wiki_jobs", async () => {
  const calls = [];
  const store = createPostgresJobStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/wiki_app_state/.test(sql)) throw new Error("legacy app-state jobs fallback should not be queried");
      return { rows: [] };
    },
    withClient: async () => {
      throw new Error("readJobs should not migrate legacy jobs");
    },
    getPool: async () => ({}),
    ensureSchema: async () => true
  });

  assert.deepEqual(await store.readJobs(), []);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /FROM wiki_jobs ORDER BY updated_at DESC, id LIMIT \$1/);
});

test("Postgres job store findJob does not fall back to wiki_app_state.jobs", async () => {
  const calls = [];
  const store = createPostgresJobStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/wiki_app_state/.test(sql)) throw new Error("legacy app-state jobs fallback should not be queried");
      return { rows: [] };
    },
    withClient: async () => {
      throw new Error("findJob should not migrate legacy jobs");
    },
    getPool: async () => ({}),
    ensureSchema: async () => true
  });

  assert.equal(await store.findJob("job_missing"), null);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /FROM wiki_jobs WHERE id = \$1 LIMIT 1/);
  assert.deepEqual(calls[0].params, ["job_missing"]);
});

test("Postgres job store reads runnable job summaries without full data payloads", async () => {
  const calls = [];
  const store = createPostgresJobStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return {
        rows: [{
          id: "job_1",
          job_type: "ingest-materials",
          status: "queued",
          payload: { entryName: "轻量任务" },
          checkpoint: { step: 1 },
          progress: { stage: "queued" },
          progress_events: [],
          result: {},
          updated_at: "2026-07-09T00:00:00.000Z"
        }]
      };
    },
    withClient: async () => {
      throw new Error("readRunnableJobs should not write");
    },
    getPool: async () => ({}),
    ensureSchema: async () => true
  });

  const jobs = await store.readRunnableJobs({ types: ["ingest-materials"], limit: 5 });

  assert.equal(jobs[0].id, "job_1");
  assert.deepEqual(jobs[0].checkpoint, { step: 1 });
  assert.match(calls[0].sql, /ranked_runnable_jobs AS/);
  assert.match(calls[0].sql, /PARTITION BY job_type/);
  assert.match(calls[0].sql, /SELECT id, job_type, status, payload, checkpoint/);
  assert.match(calls[0].sql, /ORDER BY deferred_rank ASC, updated_at ASC, id/);
  assert.match(calls[0].sql, /ORDER BY deferred_rank ASC, runnable_type_rank ASC, updated_at ASC, id/);
  assert.doesNotMatch(calls[0].sql, /SELECT data FROM wiki_jobs/);
  assert.deepEqual(calls[0].params, [["queued", "running"], ["ingest-materials"], 5, 5]);
});

test("Postgres job store cleans jobs with targeted SQL instead of reading data payloads", async () => {
  const calls = [];
  const store = createPostgresJobStore({
    query: async () => {
      throw new Error("cleanupJobs should use a transaction client");
    },
    withClient: async (fn) => fn({
      query: async (sql, params) => {
        calls.push({ sql, params });
        if (/UPDATE wiki_jobs/.test(sql)) return { rowCount: 2, rows: [] };
        if (/DELETE FROM wiki_jobs/.test(sql)) return { rows: [{ result_ref: "jobs/job_old.json" }] };
        return { rows: [] };
      }
    }),
    getPool: async () => ({}),
    ensureSchema: async () => true
  });

  const cleanup = await store.cleanupJobs({
    maxAgeMs: 24 * 60 * 60 * 1000,
    maxCompleted: 0,
    staleRunningMs: 60 * 1000,
    nowMs: Date.parse("2026-07-09T00:00:00.000Z")
  });

  assert.equal(cleanup.removedJobs, 1);
  assert.equal(cleanup.staleJobs, 2);
  assert.deepEqual(cleanup.resultRefs, ["jobs/job_old.json"]);
  const updateCall = calls.find((call) => /UPDATE wiki_jobs/.test(call.sql));
  const deleteCall = calls.find((call) => /DELETE FROM wiki_jobs/.test(call.sql));
  assert.ok(updateCall);
  assert.ok(deleteCall);
  assert.match(updateCall.sql, /error = \$1::text/);
  assert.match(updateCall.sql, /job_type <> 'financing-radar-scan'/);
  assert.match(updateCall.sql, /'message', \$1::text/);
  assert.match(updateCall.sql, /clock_timestamp\(\) AS observed_at/);
  assert.match(updateCall.sql, /FOR UPDATE OF job SKIP LOCKED/);
  assert.match(updateCall.sql, /lease_expires_at < cleanup_clock\.observed_at/);
  assert.match(updateCall.sql, /'terminalExecution'.*'leaseId', lease_id.*'terminalStatus', 'failed'/su);
  assert.deepEqual(updateCall.params, ["任务长时间无心跳，已自动终止。", 60 * 1000]);
  assert.doesNotMatch(calls.map((call) => call.sql).join("\n"), /SELECT data FROM wiki_jobs/);
  assert.equal(deleteCall.params[1], 0);
  assert.equal(deleteCall.params[2], 20);
  assert.match(deleteCall.sql, /protected_industry_failure/);
  assert.match(deleteCall.sql, /wiki_jobs\.version = terminal_jobs\.version/);
  assert.match(deleteCall.sql, /wiki_jobs\.status = terminal_jobs\.status/);
  assert.match(deleteCall.sql, /wiki_jobs\.status IN \('completed', 'failed', 'cancelled'\)/);
});

test("Postgres job store finalizes a job without rewriting its large payload", async () => {
  const calls = [];
  const client = {
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rowCount: 1, rows: [] };
    }
  };
  const store = createPostgresJobStore({
    query: async () => ({ rows: [] }),
    withClient: async (fn) => fn(client),
    getPool: async () => client,
    ensureSchema: async () => true
  });

  await store.finalizeJob({
    id: "job_large_pdf",
    type: "industry-prospectus-analysis",
    status: "completed",
    payload: { dataBase64: "large-pdf-payload" },
    result: { ok: true, status: "draft", draftId: "draft_1" },
    progress: { stage: "prospectus-publish", status: "warning" },
    progressEvents: [],
    completedAt: "2026-07-22T11:56:02.303Z",
    updatedAt: "2026-07-22T11:56:02.303Z"
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /WITH finalization_owner AS MATERIALIZED/u);
  assert.match(calls[0].sql, /FOR UPDATE/u);
  assert.match(calls[0].sql, /lease_expires_at > clock_timestamp\(\)/u);
  assert.match(calls[0].sql, /job_type = \$12::text/u);
  assert.match(calls[0].sql, /\$2::text IN \('completed', 'failed', 'cancelled'\)/u);
  assert.match(calls[0].sql, /'terminalExecution'.*'leaseId', lease_id.*'terminalStatus', \$2::text/su);
  assert.doesNotMatch(calls[0].sql, /payload\s*=/u);
  assert.doesNotMatch(JSON.stringify(calls[0].params), /large-pdf-payload/u);
  assert.equal(calls[0].params[1], "completed");
  assert.match(calls[0].params[2], /draft_1/u);
  assert.equal(calls[0].params[11], "industry-prospectus-analysis");
});

test("unconfirmed finalization cannot upsert missing jobs or rewrite an existing terminal result", async () => {
  for (const current of [null, { id: "job", status: "completed", result: { draftId: "retained" } }]) {
    const writes = [];
    const store = createPostgresJobStore({
      query: async () => ({ rows: current ? [{ data: current }] : [] }),
      getPool: async () => ({ query: async sql => { writes.push(sql); return { rows: [], rowCount: 0 }; } }),
      ensureSchema: async () => {}
    });
    const result = await store.finalizeJob({ id: "job", status: "failed", leaseId: "obsolete", result: { draftId: "late" } });
    assert.equal(result.conflict, true);
    assert.equal(result.code, "JOB_FINALIZE_CONFLICT");
    assert.equal(writes.length, 1);
    assert.doesNotMatch(writes[0], /INSERT INTO/u);
    if (current) assert.deepEqual(result.result, current.result);
  }
});

test("unavailable Postgres cannot confirm finalization", async () => {
  const store = createPostgresJobStore({ getPool: async () => null, query: async () => assert.fail("no database") });
  const result = await store.finalizeJob({ id: "job", status: "completed" });
  assert.equal(result.conflict, true);
  assert.equal(result.code, "JOB_STORE_UNAVAILABLE");
});

test("Postgres job upsert rejects stale versions and terminal-to-runnable regressions", async () => {
  const calls = [];
  await upsertJobWithClient({
    query: async (sql, params) => { calls.push({ sql, params }); return { rowCount: 0, rows: [] }; }
  }, {
    id: "job_terminal_race",
    type: "industry-prospectus-analysis",
    status: "queued",
    version: 7
  }, { expectedVersion: 7 });

  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /wiki_jobs\.version = \$21::bigint/u);
  assert.match(calls[0].sql, /wiki_jobs\.job_type = EXCLUDED\.job_type/u);
  assert.match(calls[0].sql, /wiki_jobs\.status = 'running' AND EXCLUDED\.status IN \('completed', 'failed', 'cancelled'\)/u);
  assert.doesNotMatch(calls[0].sql, /wiki_jobs\.status = 'completed'.*EXCLUDED\.status.*queued/su);
  assert.equal(calls[0].params[20], 7);
  assert.equal(calls[0].params[21], false);
});

test("Postgres job upsert cannot change the persisted task type", async () => {
  const calls = [];
  await upsertJobWithClient({
    query: async (sql, params) => { calls.push({ sql, params }); return { rowCount: 0, rows: [] }; }
  }, {
    id: "job_type_guard",
    type: "wiki-lint-remediation",
    status: "running",
    version: 3,
    leaseId: "lease"
  }, { expectedVersion: 3 });

  assert.match(calls[0].sql, /wiki_jobs\.job_type = EXCLUDED\.job_type/u);
  assert.equal(calls[0].params[1], "wiki-lint-remediation");
});

test("Postgres job upsert allows an explicitly requested failed execution retry", async () => {
  const calls = [];
  await upsertJobWithClient({
    query: async (sql, params) => { calls.push({ sql, params }); return { rowCount: 1, rows: [] }; }
  }, {
    id: "job_failed_retry",
    type: "industry-research-draft-reaudit",
    status: "queued",
    version: 4
  }, { expectedVersion: 4, allowFailedRetry: true });

  assert.match(calls[0].sql, /\$22::boolean AND wiki_jobs\.status = 'failed' AND EXCLUDED\.status = 'queued'/u);
  assert.equal(calls[0].params[21], true);
});

test("Postgres claim atomically clears shutdown metadata and installs a versioned lease", async () => {
  const calls = [];
  const row = {
    id: "job_claim",
    job_type: "industry-prospectus-analysis",
    status: "running",
    payload: { source: "prospectus" },
    version: 4,
    lease_id: "lease_claim",
    lease_expires_at: "2026-07-23T05:15:00.000Z",
    updated_at: "2026-07-23T05:00:00.000Z",
    heartbeat_at: "2026-07-23T05:00:00.000Z"
  };
  const client = {
    query: async (sql, params) => { calls.push({ sql, params }); return { rowCount: 1, rows: [{ ...row, version: sql.startsWith("SELECT id,job_type") ? 3 : 4 }] }; }
  };
  const store = createPostgresJobStore({
    query: client.query,
    withClient: async (fn) => fn(client),
    getPool: async () => client,
    ensureSchema: async () => true
  });

  const claimed = await store.claimJob("job_claim", {
    expectedVersion: 3,
    expectedType: "industry-prospectus-analysis",
    expectedPayload: { source: "prospectus" },
    leaseId: "lease_claim",
    leaseDurationMs: 15 * 60 * 1000,
    nowMs: Date.parse("2026-07-23T05:00:00.000Z")
  });

  assert.equal(claimed.version, 4);
  assert.equal(claimed.leaseId, "lease_claim");
  assert.match(calls[2].sql, /version = version \+ 1/u);
  assert.match(calls[2].sql, /shutdown_at = NULL/u);
  assert.match(calls[2].sql, /lease_expires_at <= observed_at/u);
  assert.match(calls[2].sql, /clock_timestamp\(\) AS observed_at/u);
  assert.match(calls[2].sql, /lease_id <> \$2/u);
  assert.equal(calls[2].params[3], 3);
  assert.equal(calls[2].params[4], "industry-prospectus-analysis");
  assert.equal(calls[2].params[5], true);
  assert.equal(calls[2].params[6], JSON.stringify({ source: "prospectus" }));
  assert.equal(calls[2].params[2], 15 * 60 * 1000);
});

test("Postgres heartbeat and shutdown use lease-fenced metadata-only updates", async () => {
  const calls = [];
  const client = { query: async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [{ id: "job", job_type: "ingest-materials", status: "running", payload: { source: "x" },
      checkpoint: { artifact: "retained" }, version: 4, lease_id: "owner" }] };
  } };
  const store = createPostgresJobStore({ query: client.query, withClient: fn => fn(client),
    getPool: async () => client, ensureSchema: async () => {} });
  const base = { id: "job", type: "ingest-materials", status: "running", payload: { source: "x" },
    checkpoint: { artifact: "stale" }, version: 3, leaseId: "owner" };
  await store.upsertJob(base, { leaseDurationMs: 60000, persistenceKind: "heartbeat" });
  await store.upsertJob({ ...base, shutdownAt: "2026-09-30T12:00:00Z", shutdownReason: "SIGTERM" },
    { leaseDurationMs: 60000, persistenceKind: "shutdown" });
  const updates = calls.filter(item => item.sql.includes("UPDATE wiki_jobs SET"));
  for (const call of updates) {
    const assignments = call.sql.slice(call.sql.indexOf("UPDATE wiki_jobs SET"), call.sql.indexOf("FROM lease_clock"));
    assert.doesNotMatch(assignments, /checkpoint\s*=/u);
    assert.doesNotMatch(assignments, /payload\s*=/u);
    assert.match(call.sql, /wiki_jobs\.payload=\$8::jsonb/u);
    assert.match(call.sql, /wiki_jobs\.lease_id=\$3/u);
  }
  assert.equal(updates[0].params[8], "heartbeat");
  assert.equal(updates[1].params[8], "shutdown");
});

test("invalid lease identities and durations cannot claim a Postgres job", async () => {
  const store = createPostgresJobStore({ query: async () => {}, ensureSchema: async () => {},
    getPool: async () => ({ query: async () => assert.fail("invalid claim must not write") }) });
  for (const options of [{}, { leaseId: " " }, { leaseId: "lease", leaseDurationMs: -1 },
    { leaseId: "lease", leaseDurationMs: Infinity }]) {
    assert.equal(await store.claimJob("job", options), null);
  }
});


test("notification selection excludes durable claims before its limit without hiding jobs from normal reads", async () => {
  const calls = [];
  const store = createPostgresJobStore({ query: async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; } });
  await store.readIngestJobSummaries({ radarOnly: true, statuses: ["completed"], order: "oldest", limit: 5, excludeRadarNotificationClaims: true });
  assert.match(calls[0].sql, /NOT EXISTS[\s\S]*notification_claim.job_id = wiki_jobs.id/);
  assert.match(calls[0].sql, /notification_claim.notify_key = 'job:' \|\| wiki_jobs.id/);
  assert.match(calls[0].sql, /notification_claim.status <> 'retryable'/);
  assert.match(calls[0].sql, /ORDER BY updated_at ASC, id/);
  assert.ok(calls[0].sql.indexOf("NOT EXISTS") < calls[0].sql.indexOf("LIMIT"));
  await store.readIngestJobSummaries({ radarOnly: true, statuses: ["completed"] });
  assert.doesNotMatch(calls[1].sql, /wiki_financing_radar_notify_claims/);
});
