"use strict";

const assert = require("node:assert/strict");
const {
  createPostgresLintResearchStore
} = require("../../storage/postgres/quality/postgres-lint-research-store.js");

async function verifyLintResearchCommit({ pool, query }) {
  const withClient = async action => {
    const client = await pool.connect();
    try { return await action(client); }
    finally { client.release(); }
  };
  const store = createPostgresLintResearchStore({ withClient });
  const original = { id: "lint-research-fixture", status: "open", severity: "warn",
    targetType: "entry", targetId: "entry", detail: { existing: true } };
  await query(`INSERT INTO wiki_lint_findings(id,status,severity,target_type,target_id,data)
    VALUES($1,'open','warn','entry','entry',$2::jsonb)`, [original.id, JSON.stringify(original)]);
  const committed = await store.commitLintFindingResearch({
    findingId: original.id,
    expectedFinding: original,
    research: { draftIds: ["visible-draft"], addedDrafts: 1 },
    updatedAt: "2026-09-30T00:00:00.000Z"
  });
  assert.equal(committed.ok, true);
  assert.equal(committed.finding.status, "awaiting_review");
  assert.deepEqual(committed.finding.detail.research.draftIds, ["visible-draft"]);
  const stale = await store.commitLintFindingResearch({
    findingId: original.id, expectedFinding: original, research: { draftIds: ["other"] },
    updatedAt: "2026-09-30T00:01:00.000Z"
  });
  assert.equal(stale.code, "LINT_RESEARCH_INPUT_CONFLICT");
  const current = (await query("SELECT status,data FROM wiki_lint_findings WHERE id=$1", [original.id])).rows[0];
  assert.equal(current.status, "awaiting_review");
  assert.deepEqual(current.data.detail.research.draftIds, ["visible-draft"]);
  await query("DELETE FROM wiki_lint_findings WHERE id=$1", [original.id]);
  const deleted = await store.commitLintFindingResearch({
    findingId: original.id, expectedFinding: current.data, research: { draftIds: ["other"] },
    updatedAt: "2026-09-30T00:02:00.000Z"
  });
  assert.equal(deleted.code, "LINT_RESEARCH_INPUT_CONFLICT");
  assert.equal((await query("SELECT count(*)::int AS count FROM wiki_lint_findings WHERE id=$1", [original.id])).rows[0].count, 0);
}

module.exports = { verifyLintResearchCommit };
