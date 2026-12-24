"use strict";
const assert = require("node:assert/strict");

async function verifyCandidateNameWork({ seed, query, candidateStore }) {
  const claim = key => candidateStore.claimFinancingRadarCandidateWork([{ storageKey: key }], {
    leaseId: `name-${key}`, purpose: "correct_name", leaseDurationMs: 60000
  });
  for (const status of ["queued", "running", "missing", "completed", "failed", "cancelled"]) {
    const key = `name-bound-${status}`;
    await seed(key);
    await query("UPDATE wiki_financing_radar_candidates SET workflow_outcome='failed' WHERE candidate_key=$1", [key]);
    if (status === "missing") await query("DELETE FROM wiki_jobs WHERE id=$1", [key]);
    else await query("UPDATE wiki_jobs SET status=$2 WHERE id=$1", [key, status]);
    const result = await claim(key);
    if (["queued", "running", "missing"].includes(status)) { assert.equal(result, null); continue; }
    assert.ok(result, `terminal ${status} permits correction`);
    const checkpoint = await candidateStore.checkpointFinancingRadarCandidateWork(result.work, { purpose: "enqueue", step: "correcting" });
    assert.ok(checkpoint);
    const row = (await query("SELECT work_checkpoint FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0];
    assert.equal(row.work_checkpoint.purpose, "correct_name");
    assert.ok(await candidateStore.releaseFinancingRadarCandidateWork(checkpoint.work, { checkpoint: { purpose: "enqueue" } }));
    const released = (await query("SELECT work_checkpoint FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0];
    assert.equal(released.work_checkpoint.purpose, "correct_name");
  }
  for (const outcome of ["published", "archived", "failed"]) {
    const key = `name-protected-${outcome}`;
    await seed(key);
    await query("UPDATE wiki_jobs SET status='failed' WHERE id=$1", [key]);
    await query("UPDATE wiki_financing_radar_candidates SET workflow_outcome=$2 WHERE candidate_key=$1", [key, outcome]);
    const result = outcome === "failed"
      ? await candidateStore.claimFinancingRadarCandidateWork([{ storageKey: key }], { leaseId: key, purpose: "enqueue" })
      : await claim(key);
    assert.equal(result, null);
  }
  await seed("name-binding-changed");
  await query("UPDATE wiki_jobs SET status='failed' WHERE id='name-binding-changed'");
  const owned = await claim("name-binding-changed");
  assert.ok(owned);
  await query("UPDATE wiki_jobs SET status='running' WHERE id='name-binding-changed'");
  assert.equal(await candidateStore.checkpointFinancingRadarCandidateWork(owned.work, { step: "stale" }), null);
  assert.equal(await candidateStore.releaseFinancingRadarCandidateWork(owned.work, {}), null);
}
module.exports = { verifyCandidateNameWork };
