"use strict";

const { createHash } = require("node:crypto");
const { stableSerialize } = require("../../../shared/derived-artifact-model.js");
const { Result } = require("../../../shared/result.js");
const { lockRadarCandidateExecution } = require("./postgres-radar-candidate-execution-guard.js");

function draftRevision(draft) {
  return createHash("sha256").update(stableSerialize(draft)).digest("hex");
}

async function readRadarDraftApprovalBinding(client, draftId) {
  if (!String(draftId || "").trim()) return invalid();
  const result = await client.query(`SELECT d.data AS draft, c.candidate_key, c.data AS candidate
    FROM wiki_drafts d LEFT JOIN LATERAL (
      SELECT candidate_key, data FROM wiki_financing_radar_candidates
      WHERE data->>'autoIngestDraftId'=d.id ORDER BY candidate_key LIMIT 2
    ) c ON true WHERE d.id=$1`, [draftId]);
  if (!result.rows?.length) return Result.fail("草稿不存在", { code: "RADAR_DRAFT_NOT_FOUND", retryable: false });
  if (result.rows.length !== 1) return Result.fail("草稿关联多个候选，需要核对归属", { code: "RADAR_DRAFT_APPROVAL_CONFLICT", retryable: false });
  const row = result.rows[0];
  return Result.ok({ draft: row.draft, draftRevision: draftRevision(row.draft),
    candidate: row.candidate_key ? { ...row.candidate, storageKey: row.candidate_key } : null });
}

async function lockRadarDraftApproval(client, execution, draftId) {
  if (!execution) return Result.ok({ receipt: null });
  if (!execution.taskId || !/^[a-f0-9]{64}$/.test(execution.draftRevision || "")) return invalid();
  const owned = await lockRadarCandidateExecution(client, execution);
  if (!owned.ok) return owned;
  const row = owned.row;
  if (row.work_checkpoint?.purpose !== "review_retained_draft"
    || row.data?.autoIngestTaskId !== execution.taskId
    || row.data?.autoIngestDraftId !== draftId) return invalid();
  const draft = (await client.query("SELECT data FROM wiki_drafts WHERE id=$1 FOR UPDATE", [draftId])).rows?.[0]?.data;
  if (!draft || draftRevision(draft) !== execution.draftRevision) return invalid();
  // This row lock remains held until COMMIT, even when publication clears the lease fields.
  return Result.ok({ receipt: { expiresAt: row.lease_expires_at } });
}

async function verifyRadarDraftApprovalDeadline(client, receipt) {
  if (!receipt) return Result.ok();
  const result = await client.query("SELECT clock_timestamp() < $1::timestamptz AS radar_draft_approval_live", [receipt.expiresAt]);
  return result.rows?.[0]?.radar_draft_approval_live === true ? Result.ok()
    : Result.fail("草稿复审租约已过期，保留原草稿并停止发布", { code: "RADAR_CANDIDATE_LEASE_LOST", retryable: false });
}

function invalid() {
  return Result.fail("草稿复审身份、用途或正文版本已变化，停止发布", {
    code: "RADAR_DRAFT_APPROVAL_CONFLICT", retryable: false
  });
}

module.exports = { lockRadarDraftApproval, verifyRadarDraftApprovalDeadline, readRadarDraftApprovalBinding };
