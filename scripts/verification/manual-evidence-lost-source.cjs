"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { verifyEvidenceHttpDisconnect } = require("./manual-evidence-http-disconnect.cjs");
const { createPostgresFinancingRadarWorkRepository } = require("../../storage/postgres/radar/postgres-financing-radar-work-repository.js");
const { createPostgresManualEvidenceSourceRetryStore } = require("../../storage/postgres/radar/postgres-manual-evidence-source-retry-store.js");
const { createPostgresManualEvidenceStageRecoveryStore } = require("../../storage/postgres/radar/postgres-manual-evidence-stage-recovery-store.js");
const { createPostgresManualEvidenceRetentionStore } = require("../../storage/postgres/radar/postgres-manual-evidence-retention-store.js");
const { createPostgresManualEvidenceReviewStore } = require("../../storage/postgres/radar/postgres-manual-evidence-review-store.js");
const { createFinancingCandidateSourceStore } = require("../../radar-company/financing-candidate-source-store.js");
const { createManualEvidenceSourceRecoveryService } = require("../../radar-company/manual-evidence-source-recovery-service.js");
const { createFinancingRadarAdminService } = require("../../radar-company/admin-service.js");
async function verifyManualEvidenceLostSource({ pool, query, deleted = false }) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "manual-evidence-fetch-"));
  const key = deleted ? "manual-evidence-deleted-fetch" : "manual-evidence-lost-fetch";
  try {
    const candidate = { id: key, storageKey: key, companyName: "星河", autoIngestTaskId: `${key}-original-budget` };
    await query("INSERT INTO wiki_financing_radar_candidates(candidate_key,data,version) VALUES($1,$2,1)", [key, JSON.stringify(candidate)]);
    await query(`INSERT INTO wiki_pipeline_stage_checkpoints(task_id,namespace,owner_type,owner_id,status,data,revision)
      VALUES($1,'radar-model-budget-v1','radar_candidate',$2,'running',$3,1)`, [`radar-model-budget-v1:${candidate.autoIngestTaskId}`, key,
      JSON.stringify({ version: 1, taskId: candidate.autoIngestTaskId, startedAt: Date.now(), limits: { maxCalls: 1, maxTokens: 1000, maxDurationMs: 600000 }, calls: [] })]);
    const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
    const work = createPostgresFinancingRadarWorkRepository({ withClient, candidateKey: value => value.storageKey, dateOrNull: value => value });
    const store = { isEnabled: () => true,
      ...createPostgresManualEvidenceSourceRetryStore({ withClient }), ...createPostgresManualEvidenceStageRecoveryStore({ withClient }), ...createPostgresManualEvidenceRetentionStore({ withClient }), ...createPostgresManualEvidenceReviewStore({ query, withClient }),
      readFinancingRadarState: async () => ({ candidates: (await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows.map(row => row.data) }),
      checkFinancingRadarCandidateWork: work.checkCandidateWork, claimFinancingRadarCandidateWork: work.claimCandidateWork,
      checkpointFinancingRadarCandidateWork: work.checkpointCandidateWork, releaseFinancingRadarCandidateWork: work.releaseCandidateWork };
    const readRow = async () => (await query("SELECT * FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key])).rows[0];
    const readLedger = async () => (await query("SELECT * FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [`radar-model-budget-v1:${candidate.autoIngestTaskId}`])).rows[0];
    const ledgerBefore = await readLedger(); let replacement, fetches = 0;
    const result = await verifyEvidenceHttpDisconnect({ rootDir, store, candidateId: key, input: { urls: ["https://late.test/"] },
      fetchPage: async (url, options, disconnect) => {
        fetches++;
        // Inject a competing owner after fetch reservation, before the old request receives its content.
        if (deleted) await query("DELETE FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [key]);
        else await query(`UPDATE wiki_financing_radar_candidates SET lease_id='replacement-owner',version=version+1,
          lease_expires_at=now()+interval '5 minutes',data=jsonb_set(data,'{companyName}','"人工修订名称"') WHERE candidate_key=$1`, [key]);
        replacement = await readRow();
        await disconnect(options.signal);
        return { url, title: "融资来源", text: "失租后返回的有效来源正文。".repeat(40) };
      } });
    assert.equal(fetches, 1); assert.equal(result.ok, false);
    assert.ok(result.retentionReceipt, result.error);
    const sourceStore = createFinancingCandidateSourceStore({ sourceDir: path.join(rootDir, "data", "financing-radar-sources") });
    const intentIds = await sourceStore.listSourceRetentionIntents(); await sourceStore.closeSourceRetentionScan();
    const intents = await Promise.all(intentIds.map(id => sourceStore.readSourceRetentionIntent(id)));
    const localIntent = intents.find(intent => intent.sourceSnapshot.ref === result.retentionReceipt.sourceSnapshot.ref);
    assert.ok(localIntent); assert.equal(localIntent.version, 2);
    assert.equal(localIntent.progress.completed.length, 1);
    assert.deepEqual(localIntent.sourceSnapshot, result.retentionReceipt.sourceSnapshot);
    assert.equal(localIntent.identity.candidateKey, key);
    assert.equal(localIntent.identity.leaseId, result.retentionReceipt.execution.leaseId);
    assert.deepEqual(await readRow(), replacement); assert.deepEqual(await readLedger(), ledgerBefore);
    const records = await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE namespace='radar-evidence-source-v1' AND owner_id=$1", [key]);
    assert.equal(records.rows.length, 1); assert.deepEqual(records.rows[0].data, result.retentionReceipt);
    const admin = createFinancingRadarAdminService({ rootDir, postgresWikiStore: store });
    const listed = await admin.runAction({ action: "list-retained-evidence", candidateKey: key, limit: 1 });
    assert.equal(listed.ok, true, listed.error); assert.equal(listed.receipts.length, 1);
    const read = await admin.runAction({ action: "read-retained-evidence", retentionId: listed.receipts[0].id });
    assert.equal(read.ok, true, read.error); assert.match(read.text, /失租后返回的有效来源正文/);
    const snapshot = result.retentionReceipt.sourceSnapshot;
    const patch = { sourceTextRef: snapshot.ref, sourceTextSnapshot: snapshot, sourceTextTruncated: false,
      manualEvidenceEvaluationStatus: "pending", manualEvidenceUrls: ["https://late.test/"] };
    const replay = await Promise.all(Array.from({ length: 8 }, () => store.retainManualEvidenceSource({ candidateKey: key,
      ...result.retentionReceipt.execution }, patch, "concurrent replay")));
    assert.ok(replay.every(value => value.ok && value.replayed));
    assert.deepEqual(await readRow(), replacement); assert.deepEqual(await readLedger(), ledgerBefore);
    if (deleted) {
      // Simulate file publication without any subsequent candidate/journal commit.
      const orphan = await sourceStore.storeRadarCandidateSourceSnapshot(candidate, "文件已保存但数据库尚未确认的正文", {
        retentionIdentity: { candidateKey: key, ...result.retentionReceipt.execution }
      });
      const sourceRecovery = createManualEvidenceSourceRecoveryService({ sourceStore, store });
      try {
        const recovered = await sourceRecovery.consume();
        assert.equal(recovered.ok, true, recovered.error); assert.deepEqual(recovered.failures, []);
        assert.equal(recovered.retained, 2);
        const after = await admin.runAction({ action: "list-retained-evidence", candidateKey: key });
        const receipt = after.receipts.find(value => value.sourceSnapshot.ref === orphan.ref);
        assert.ok(receipt);
        const restored = await admin.runAction({ action: "read-retained-evidence", retentionId: receipt.id });
        assert.equal(restored.text, "文件已保存但数据库尚未确认的正文");
        assert.equal((await sourceRecovery.consume()).retained, 0);
      } finally { await sourceRecovery.stop(); }
      assert.deepEqual(await readLedger(), ledgerBefore);
      const missing = await admin.runAction({ action: "preview-evidence-recovery", candidateId: key });
      assert.equal(missing.code, "RADAR_EVIDENCE_REVIEW_IDENTITY_REQUIRED");
      assert.equal(await readRow(), undefined);
      return;
    }
    const preview = await admin.runAction({ action: "preview-evidence-recovery", candidateId: key });
    // Confirm a stable snapshot first, then prove later independent sources invalidate it.
    const confirmed = await admin.runAction({ action: "confirm-evidence-recovery-review", candidateId: key,
      expectedSnapshotHash: preview.snapshotHash, evidence: "isolated retained-source fixture", conclusion: "records-reviewed" }, { actor: "fixture-admin" });
    assert.equal(confirmed.ok, true, confirmed.error);
    const next = await sourceStore.storeRadarCandidateSourceSnapshot(candidate, "新增独立来源");
    assert.equal((await store.retainManualEvidenceSource({ candidateKey: key, ...result.retentionReceipt.execution },
      { ...patch, sourceTextRef: next.ref, sourceTextSnapshot: next.snapshot }, "new source")).ok, true);
    const stale = await admin.runAction({ action: "confirm-evidence-recovery-review", candidateId: key,
      expectedSnapshotHash: preview.snapshotHash, evidence: "isolated retained-source fixture", conclusion: "records-reviewed" }, { actor: "fixture-admin" });
    assert.equal(stale.code, "RADAR_EVIDENCE_REVIEW_CONFLICT");
    const firstPage = await admin.runAction({ action: "list-retained-evidence", candidateKey: key, limit: 1 });
    assert.ok(firstPage.nextCursor);
    const lastPage = await admin.runAction({ action: "list-retained-evidence", candidateKey: key, afterId: firstPage.nextCursor, limit: 1 });
    assert.equal(lastPage.nextCursor, null); assert.equal(lastPage.receipts.length, 1);
    assert.notEqual(firstPage.receipts[0].id, lastPage.receipts[0].id);
    assert.deepEqual(await readRow(), replacement); assert.deepEqual(await readLedger(), ledgerBefore);
  } finally { await fs.rm(rootDir, { recursive: true, force: true }); }
}
module.exports = { verifyManualEvidenceLostSource };
