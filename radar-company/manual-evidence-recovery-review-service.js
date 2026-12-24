"use strict";
const { manualEvidenceReviewSnapshotHash } = require("../shared/manual-evidence-review-contract.js");
const { Result } = require("../shared/result.js");
const { inspectManualEvidenceFetchBudget } = require("./manual-evidence-fetch-budget.js");
const { observeModelBudget } = require("../ai/public.js");
function createManualEvidenceRecoveryReviewService({ store, readSourceSnapshot }) {
  async function preview(payload = {}) {
    const candidateId = typeof payload.candidateId === "string" ? payload.candidateId.trim() : "";
    if (!candidateId || candidateId.length > 1024) return Result.fail("必须指定单个有效候选 ID", { code: "RADAR_EVIDENCE_REVIEW_INVALID" });
    if (!store?.readManualEvidenceRecoveryReview) return Result.fail("权威核验查询不可用", { code: "RADAR_EVIDENCE_REVIEW_UNAVAILABLE" });
    try {
      const rows = await store.readManualEvidenceRecoveryReview(candidateId);
      if (rows.length !== 1 || rows[0].candidate_id !== candidateId) return Result.fail("候选不存在或身份不唯一", { code: "RADAR_EVIDENCE_REVIEW_IDENTITY_REQUIRED" });
      const row = rows[0];
      const observedAt = row.observed_at;
      const modelBound = row.business_task_id && row.owner_type === "radar_candidate"
        && row.owner_id === row.candidate_key && row.model_budget?.taskId === row.business_task_id;
      const model = !row.ledger_id ? { state: "missing", usage: null }
        : !modelBound ? { state: "identity-conflict", usage: null }
          : modelObservation(row.model_budget);
      const fetch = row.fetch_budget;
      const fetchValid = inspectManualEvidenceFetchBudget(fetch, true).ok;
      const time = row.time_budget;
      return Result.ok({ readOnly: true, snapshotScope: "single-statement", observedAt, isInvoice: false,
        snapshotHash: manualEvidenceReviewSnapshotHash(row),
        candidateId, candidateKey: row.candidate_key, candidateVersion: row.version, taskId: row.business_task_id || null,
        outcome: row.workflow_outcome, lease: { id: row.lease_id, expiresAt: row.lease_expires_at },
        retained: { independentSources: row.retained_sources || [], draftId: row.draft_id || null, entryId: row.entry_id || null,
          sourceSnapshot: row.source_snapshot ? { version: row.source_snapshot.version, ref: row.source_snapshot.ref,
            digest: row.source_snapshot.digest, byteSize: row.source_snapshot.byteSize } : null },
        failureCode: row.evidence_stage?.code || "", recovery: row.recovery || null,
        model: { ...model, ledgerId: row.ledger_id || null, revision: row.ledger_revision || null },
        fetch: { state: !fetch ? "missing" : fetchValid ? "recorded-reservations" : "invalid", chargedAttempts: fetchValid ? fetch.attempts.length : null },
        time: { state: !time ? "missing" : time.version === 2 ? "recorded-unverified" : "legacy-history-required",
          version: time?.version ?? null, limitMs: time?.limitMs ?? null, chargedMs: time?.chargedMs ?? null,
          settledMs: time?.settledMs ?? null, uncertainMs: time?.uncertainMs ?? null,
          reservedMs: time?.reservation?.status === "reserved" ? time.reservation.ms : null },
        automaticGrantAllowed: false, nextAction: "verify_recorded_usage_and_retained_sources" });
    } catch (error) { return Result.fail(error, { code: "RADAR_EVIDENCE_REVIEW_READ_FAILED" }); }
  }
  async function confirm(payload = {}, execution = {}) {
    const candidateId = typeof payload.candidateId === "string" ? payload.candidateId.trim() : "";
    const actor = typeof execution.actor === "string" ? execution.actor.trim() : "";
    const evidence = typeof payload.evidence === "string" ? payload.evidence.trim() : "";
    if (!candidateId || candidateId.length > 1024 || !actor || actor.length > 256 || !evidence || evidence.length > 2000
      || !/^[a-f0-9]{64}$/.test(payload.expectedSnapshotHash || "")
      || !["records-reviewed", "history-unresolved"].includes(payload.conclusion)) {
      return Result.fail("缺少核验快照、依据、结论或已认证操作人", { code: "RADAR_EVIDENCE_REVIEW_INVALID" });
    }
    if (!store?.confirmManualEvidenceRecoveryReview) return Result.fail("核验确认存储不可用", { code: "RADAR_EVIDENCE_REVIEW_UNAVAILABLE" });
    try {
      return await store.confirmManualEvidenceRecoveryReview({ candidateId, actor, evidence,
        conclusion: payload.conclusion, expectedSnapshotHash: payload.expectedSnapshotHash });
    } catch (error) { return Result.fail(error, { code: "RADAR_EVIDENCE_REVIEW_CONFIRM_FAILED" }); }
  }
  async function listRetainedSources(payload = {}) {
    if (!store?.listManualEvidenceRetainedSources) return Result.fail("来源保留查询不可用", { code: "RADAR_RETAINED_SOURCE_UNAVAILABLE" });
    try { return await store.listManualEvidenceRetainedSources({ candidateKey: payload.candidateKey, afterId: payload.afterId, limit: payload.limit }); }
    catch (error) { return Result.fail(error, { code: "RADAR_RETAINED_SOURCE_UNAVAILABLE" }); }
  }
  async function readRetainedSource(payload = {}) {
    let item;
    try {
      if (payload.candidateId !== undefined) {
        const review = await preview(payload);
        if (!review.ok) return review;
        const sources = review.retained.independentSources;
        item = Array.isArray(sources) ? sources.find(source => source?.id === payload.retentionId && source.candidateKey === review.candidateKey) : null;
      } else if (store?.readManualEvidenceRetainedSource) {
        const retained = await store.readManualEvidenceRetainedSource(payload.retentionId);
        if (!retained.ok) return retained;
        item = retained.receipt;
      }
      if (!item || !readSourceSnapshot || (payload.candidateKey !== undefined && payload.candidateKey !== item.candidateKey)) {
        return Result.fail("保留来源不存在或归属不匹配", { code: "RADAR_RETAINED_SOURCE_UNAVAILABLE" });
      }
      return Result.ok({ receipt: item, text: await readSourceSnapshot(item.sourceSnapshot), readOnly: true });
    } catch (error) { return Result.fail(error, { code: "RADAR_RETAINED_SOURCE_UNAVAILABLE", ...(item ? { receipt: item } : {}) }); }
  }
  return { preview, confirm, listRetainedSources, readRetainedSource };
}
function modelObservation(checkpoint) {
  const result = observeModelBudget(checkpoint);
  return result.ok ? { state: result.retired ? "retired" : "recorded", usage: result.usage, limits: result.limits }
    : { state: "invalid", usage: null, code: result.code };
}
module.exports = { createManualEvidenceRecoveryReviewService };
