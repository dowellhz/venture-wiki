"use strict";

const assert = require("node:assert/strict");
const { createPostgresFinancingRadarWorkRepository } = require("../../storage/postgres/radar/postgres-financing-radar-work-repository.js");

async function verifyCandidateWorkFences({ seed, query, pool, candidateStore }) {
  for (const method of ["checkpointCandidateWork", "releaseCandidateWork"]) {
    const key = `fence-${method}`;
    await seed(key);
    const claim = await candidateStore.claimFinancingRadarCandidateWork([{ storageKey: key }], {
      leaseId: `lease-${method}`, nowMs: Date.now(), leaseDurationMs: 60000, purpose: "normalize_semantics"
    });
    assert.ok(claim);
    await query("UPDATE wiki_financing_radar_candidates SET lease_expires_at=clock_timestamp()+interval '2 seconds' WHERE candidate_key=$1", [key]);
    const before = (await query("SELECT data, work_checkpoint, version, lease_id FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0];
    const blocker = await pool.connect();
    let queryStarted;
    const started = new Promise(resolve => { queryStarted = resolve; });
    const repository = createPostgresFinancingRadarWorkRepository({
      dateOrNull: value => new Date(value).toISOString(),
      withClient: async action => {
        const client = await pool.connect();
        try {
          const pid = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
          return await action({ query: (sql, params) => {
            const result = client.query(sql, params);
            if (sql.includes("candidate_execution_owner")) queryStarted(pid);
            return result;
          } });
        } finally { client.release(); }
      }
    });
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT candidate_key FROM wiki_financing_radar_candidates WHERE candidate_key=$1 FOR UPDATE", [key]);
      const pending = repository[method](claim.work, method === "checkpointCandidateWork"
        ? { step: "late-checkpoint" } : { candidatePatch: { sourceText: "late replacement" }, checkpoint: { step: "late-release" } },
      { nowMs: Date.now(), leaseDurationMs: 60000 });
      const pid = await Promise.race([started, pending.then(() => { throw new Error("write ended before ownership query"); })]);
      let waiting = false;
      for (let attempt = 0; attempt < 50 && !waiting; attempt++) {
        waiting = (await query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1", [pid])).rows[0]?.wait_event_type === "Lock";
        if (!waiting) await query("SELECT pg_sleep(0.02)");
      }
      assert.equal(waiting, true, "verification must observe an actual PostgreSQL lock wait");
      await query("SELECT pg_sleep(2.1)");
      await blocker.query("COMMIT");
      assert.equal(await pending, null);
      const after = (await query("SELECT data, work_checkpoint, version, lease_id FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0];
      assert.deepEqual(after, before);
    } finally { await blocker.query("ROLLBACK"); blocker.release(); }
  }

  await seed("valid-work-fence");
  await query("UPDATE wiki_financing_radar_candidates SET data=data || '{\"autoIngestTaskId\":\"stable-task\"}'::jsonb WHERE candidate_key='valid-work-fence'");
  const claimed = await candidateStore.claimFinancingRadarCandidateWork([{ storageKey: "valid-work-fence" }], {
    leaseId: "valid-lease", nowMs: Date.now(), leaseDurationMs: 60000
  });
  const checkpointed = await candidateStore.checkpointFinancingRadarCandidateWork(claimed.work, { step: "verified" }, { nowMs: Date.now() });
  assert.equal(checkpointed.work.version, claimed.work.version + 1);
  assert.equal(await candidateStore.releaseFinancingRadarCandidateWork(claimed.work, {}), null);
  for (const taskId of ["replacement", "", null]) {
    assert.equal(await candidateStore.releaseFinancingRadarCandidateWork(checkpointed.work, { candidatePatch: { autoIngestTaskId: taskId } }), null);
  }
  const released = await candidateStore.releaseFinancingRadarCandidateWork(checkpointed.work, { candidatePatch: { sourceText: "owned result" } });
  assert.equal(released.candidate.sourceText, "owned result");
  assert.equal(released.candidate.autoIngestTaskId, "stable-task");
  assert.equal(released.work.leaseId, "");

  await seed("clock-delayed-work");
  await query("UPDATE wiki_financing_radar_candidates SET next_action_at=clock_timestamp()+interval '1 hour' WHERE candidate_key='clock-delayed-work'");
  assert.equal(await candidateStore.claimFinancingRadarCandidateWork([{ storageKey: "clock-delayed-work" }], {
    leaseId: "future-clock", nowMs: Date.parse("2100-01-01"), leaseDurationMs: 60000
  }), null);
  await seed("clock-owned-work");
  const clockClaim = await candidateStore.claimFinancingRadarCandidateWork([{ storageKey: "clock-owned-work" }], {
    leaseId: "clock-owner", nowMs: Date.parse("2000-01-01"), leaseDurationMs: 60000
  });
  assert.ok(clockClaim);
  const clockRow = (await query(`SELECT data, lease_expires_at,
    lease_expires_at > clock_timestamp()+interval '45 seconds' AS future,
    lease_expires_at < clock_timestamp()+interval '65 seconds' AS bounded
    FROM wiki_financing_radar_candidates WHERE candidate_key='clock-owned-work'`)).rows[0];
  assert.equal(clockRow.future && clockRow.bounded, true);
  assert.equal(Date.parse(clockRow.data.workflowWork.leaseExpiresAt), new Date(clockRow.lease_expires_at).getTime());
  assert.equal(await candidateStore.claimFinancingRadarCandidateWork([{ storageKey: "clock-owned-work" }], {
    leaseId: "clock-thief", nowMs: Date.parse("2100-01-01"), leaseDurationMs: 60000
  }), null);
  const renewed = await candidateStore.checkpointFinancingRadarCandidateWork(clockClaim.work, { step: "clock-renewed" }, {
    nowMs: Date.parse("2000-01-01"), leaseDurationMs: 60000
  });
  assert.ok(renewed);
  assert.ok(await candidateStore.releaseFinancingRadarCandidateWork(renewed.work, {}, { nowMs: Date.parse("2100-01-01") }));
  const currentTime = (await query(`SELECT updated_at <= clock_timestamp()
    AND updated_at > clock_timestamp()-interval '15 seconds' AS current_time
    FROM wiki_financing_radar_candidates WHERE candidate_key='clock-owned-work'`)).rows[0];
  assert.equal(currentTime.current_time, true);
}

module.exports = { verifyCandidateWorkFences };
