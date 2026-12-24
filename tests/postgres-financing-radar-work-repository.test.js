"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPostgresFinancingRadarWorkRepository
} = require("../storage/postgres/radar/postgres-financing-radar-work-repository.js");

test("expired draft lookup computes eligible draft IDs independently of the candidate batch", async () => {
  const reasons = ["draft-review-retention-expired", "financing-publication-window-expired"];
  const candidate = { storageKey: "c1", autoIngestDraftId: "d1" };
  const repository = createRepository(async (sql, params) => {
    assert.deepEqual(params, [reasons, 25]);
    const lookup = sql.match(/autoIngestDraftId' = ANY\(ARRAY\(([\s\S]+?)\n\s*\)\)/)?.[1];
    assert.ok(lookup);
    assert.doesNotMatch(lookup, /candidate\./);
    assert.match(lookup, /SELECT draft.id FROM wiki_drafts draft/);
    assert.match(lookup, /draft_type = '公司'/);
    assert.match(lookup, /lifecycleStatus[\s\S]*draft.status[\s\S]*'已归档'/);
    assert.match(lookup, /archiveReason' = ANY\(\$1::text\[\]\)/);
    assert.match(sql, /ORDER BY candidate.candidate_key\s+LIMIT \$2/);
    return { rows: [{ data: candidate }] };
  });
  assert.deepEqual(await repository.listExpiredDraftRadarCandidates(reasons, 25), [candidate]);
});

test("financing radar work repository claims one due candidate with skip locked", async () => {
  const queries = [];
  const repository = createRepository(async (sql, params = []) => {
    queries.push({ sql, params });
    if (!/selected AS/.test(sql)) return { rows: [] };
    return { rows: [workRow({ version: 1, leaseId: "lease_1", step: "claimed" })] };
  });

  const claim = await repository.claimCandidateWork([
    { id: "candidate_1", companyName: "示例科技" }
  ], {
    leaseId: "lease_1",
    purpose: "enqueue_ingest",
    nowMs: Date.parse("2026-08-01T08:00:00.000Z"),
    leaseDurationMs: 60_000
  });

  const claimQuery = queries.find(({ sql }) => /selected AS/.test(sql));
  assert.match(claimQuery.sql, /FOR UPDATE OF candidate SKIP LOCKED/);
  assert.match(claimQuery.sql, /work_clock AS MATERIALIZED \(SELECT clock_timestamp\(\) AS at\)/);
  assert.match(claimQuery.sql, /workflow_outcome NOT IN \('published', 'archived'\)/);
  assert.match(claimQuery.sql, /workflow_outcome <> 'failed' OR \$5::boolean/);
  assert.deepEqual(claimQuery.params[0], ["candidate_1"]);
  assert.deepEqual(claimQuery.params.slice(1), ["lease_1", 60000, "enqueue_ingest", false, false]);
  assert.equal(claim.work.version, 1);
  assert.equal(claim.work.leaseId, "lease_1");
  assert.equal(claim.work.checkpoint.step, "claimed");
});

test("financing radar work repository checkpoints with owner and version guards", async () => {
  const queries = [];
  const repository = createRepository(async (sql, params = []) => {
    queries.push({ sql, params });
    if (/candidate_execution_owner/.test(sql)) return { rows: [workRow({ version: 2, leaseId: "lease_1" })] };
    if (!/work_checkpoint =/.test(sql)) return { rows: [] };
    return { rows: [workRow({ version: 3, leaseId: "lease_1", step: "trigger_ingest" })] };
  });

  const updated = await repository.checkpointCandidateWork({
    candidateKey: "candidate_1",
    version: 2,
    leaseId: "lease_1"
  }, {
    step: "trigger_ingest",
    jobId: "job_1"
  }, {
    nowMs: Date.parse("2026-08-01T08:01:00.000Z")
  });

  const update = queries.find(({ sql }) => /work_checkpoint =/.test(sql));
  assert.match(update.sql, /version = \$2::bigint/);
  assert.match(update.sql, /lease_id = \$5/);
  assert.match(update.sql, /lease_expires_at > clock_timestamp\(\)/);
  assert.equal(updated.work.version, 3);
  assert.equal(updated.work.checkpoint.step, "trigger_ingest");
});

test("financing radar work repository releases a lease and projects workflow fields", async () => {
  const queries = [];
  const repository = createRepository(async (sql, params = []) => {
    queries.push({ sql, params });
    if (/candidate_execution_owner/.test(sql)) return { rows: [workRow({ version: 3, leaseId: "lease_1" })] };
    if (!/lease_id = ''/.test(sql)) return { rows: [] };
    return { rows: [workRow({ version: 4, leaseId: "", step: "completed" })] };
  });

  const released = await repository.releaseCandidateWork({
    candidateKey: "candidate_1",
    version: 3,
    leaseId: "lease_1"
  }, {
    status: "completed",
    outcome: "queued",
    candidatePatch: {
      autoIngestStatus: "running",
      workflow: {
        stage: "ingest_queued",
        outcome: "pending",
        blockingCode: "",
        nextAction: "run_ingest",
        nextActionAt: ""
      }
    },
    checkpoint: { step: "completed", jobId: "job_1" }
  });

  const update = queries.find(({ sql }) => /lease_id = ''/.test(sql));
  assert.match(update.sql, /workflow_stage =/);
  assert.match(update.sql, /AND lease_id = \$8/);
  assert.match(update.sql, /data->>'autoIngestTaskId' = \$3::jsonb->>'autoIngestTaskId'/);
  assert.match(update.sql, /updated_at = work_clock.at/);
  assert.match(update.sql, /lease_expires_at > clock_timestamp\(\)/);
  assert.equal(JSON.parse(update.params[2]).workflow.stage, "ingest_queued");
  assert.equal(released.work.leaseId, "");
});

test("lost candidate ownership stops checkpoint and release before any update", async () => {
  for (const method of ["checkpointCandidateWork", "releaseCandidateWork"]) {
    const queries = [];
    const repository = createRepository(async sql => { queries.push(sql); return { rows: [] }; });
    const result = await repository[method]({ candidateKey: "candidate_1", version: 2, leaseId: "lease_1" }, {});
    assert.equal(result, null);
    assert.equal(queries.some(sql => /^\s*UPDATE/.test(sql)), false);
    assert.equal(queries.filter(sql => sql.includes("candidate_execution_owner")).length, 1);
    assert.equal(queries.at(-1), "COMMIT");
  }
});

function createRepository(query) {
  return createPostgresFinancingRadarWorkRepository({
    withClient: async (fn) => fn({ query }),
    ensureSchema: async () => {},
    candidateKey: (candidate) => candidate.id,
    dateOrNull: (value) => {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? null : date.toISOString();
    }
  });
}

function workRow({ version, leaseId, step }) {
  return {
    candidate_key: "candidate_1",
    version,
    lease_id: leaseId,
    lease_expires_at: leaseId ? "2026-08-01T08:15:00.000Z" : null,
    work_checkpoint: { purpose: "enqueue_ingest", step },
    data: { id: "candidate_1", companyName: "示例科技" }
  };
}
