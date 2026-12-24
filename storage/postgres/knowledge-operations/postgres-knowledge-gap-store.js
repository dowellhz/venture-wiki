"use strict";

const { Result } = require("../../../shared/result.js");

function createPostgresKnowledgeGapStore({ query } = {}) {
  async function upsertKnowledgeGapWorkItem(item = {}) {
    const result = await query(`
      INSERT INTO wiki_knowledge_gap_work_items (
        id, fingerprint, kind, status, severity, entry_id, question, intents,
        evidence_requirements, missing_evidence, trigger_reason, next_action,
        occurrences, automatic_attempts, escalation_level, first_seen_at,
        last_seen_at, next_action_at, data, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8::jsonb,
        $9::jsonb, $10::jsonb, $11, $12,
        $13, $14, $15, $16, $16, $17, $18::jsonb, $16, $16
      )
      ON CONFLICT (fingerprint) DO UPDATE SET
        status = CASE
          WHEN wiki_knowledge_gap_work_items.status = 'resolved' THEN 'open'
          WHEN wiki_knowledge_gap_work_items.occurrences + 1 >= $19 THEN 'evidence_pending'
          ELSE wiki_knowledge_gap_work_items.status
        END,
        severity = CASE
          WHEN wiki_knowledge_gap_work_items.severity = 'high' OR EXCLUDED.severity = 'high' THEN 'high'
          ELSE EXCLUDED.severity
        END,
        question = EXCLUDED.question,
        evidence_requirements = EXCLUDED.evidence_requirements,
        missing_evidence = EXCLUDED.missing_evidence,
        trigger_reason = EXCLUDED.trigger_reason,
        next_action = CASE
          WHEN wiki_knowledge_gap_work_items.occurrences + 1 >= $19 THEN 'await_new_evidence'
          ELSE 'research_evidence'
        END,
        occurrences = wiki_knowledge_gap_work_items.occurrences + 1,
        escalation_level = CASE
          WHEN wiki_knowledge_gap_work_items.occurrences + 1 >= $19 THEN 'evidence_pending'
          ELSE wiki_knowledge_gap_work_items.escalation_level
        END,
        last_seen_at = EXCLUDED.last_seen_at,
        next_action_at = EXCLUDED.next_action_at,
        data = wiki_knowledge_gap_work_items.data || EXCLUDED.data,
        updated_at = EXCLUDED.updated_at
      RETURNING *
    `, [
      item.id, item.fingerprint, item.kind, item.status, item.severity,
      item.entryId || null, item.question, JSON.stringify(item.intents || []),
      JSON.stringify(item.evidenceRequirements || []), JSON.stringify(item.missingEvidence || []),
      item.triggerReason, item.nextAction, item.occurrences || 1, item.automaticAttempts || 0,
      item.escalationLevel || "none", item.firstSeenAt, item.nextActionAt || null,
      JSON.stringify(item.data || {}), Math.max(2, Number(item.repeatThreshold || 3))
    ]);
    return Result.ok({ workItem: mapKnowledgeGapRow(result?.rows?.[0] || {}) });
  }

  async function listKnowledgeGapWorkItems({ statuses = [], limit = 100 } = {}) {
    const normalizedStatuses = (Array.isArray(statuses) ? statuses : []).map(String).filter(Boolean);
    const result = await query(`
      SELECT *
      FROM wiki_knowledge_gap_work_items
      WHERE ($1::text[] = '{}'::text[] OR status = ANY($1::text[]))
      ORDER BY
        CASE severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
        next_action_at NULLS LAST,
        last_seen_at DESC
      LIMIT $2
    `, [normalizedStatuses, Math.max(1, Math.min(500, Number(limit || 100)))]);
    return Result.ok({ workItems: (result?.rows || []).map(mapKnowledgeGapRow) });
  }

  async function claimKnowledgeGapResearch({ id, claimedAt, maxAttempts = 3 } = {}) {
    const result = await query(`
      UPDATE wiki_knowledge_gap_work_items
      SET status = 'researching',
          next_action = 'research_in_progress',
          automatic_attempts = automatic_attempts + 1,
          next_action_at = NULL,
          updated_at = $2
      WHERE id = $1
        AND entry_id IS NOT NULL
        AND entry_id <> ''
        AND status IN ('open', 'evidence_pending')
        AND next_action = 'research_evidence'
        AND automatic_attempts < $3
      RETURNING *
    `, [id, claimedAt, Math.max(1, Number(maxAttempts || 3))]);
    const row = result?.rows?.[0];
    return Result.ok({ workItem: row ? mapKnowledgeGapRow(row) : null });
  }

  async function completeKnowledgeGapResearch({
    id,
    status,
    nextAction,
    completedAt,
    result = {}
  } = {}) {
    const normalizedStatus = ["resolved", "evidence_pending", "failed"].includes(status)
      ? status
      : "evidence_pending";
    const queryResult = await query(`
      UPDATE wiki_knowledge_gap_work_items
      SET status = $2,
          next_action = $3,
          next_action_at = NULL,
          data = data || jsonb_build_object('lastResearchResult', $4::jsonb),
          updated_at = $5
      WHERE id = $1
      RETURNING *
    `, [id, normalizedStatus, nextAction || "await_new_evidence", JSON.stringify(result || {}), completedAt]);
    const row = queryResult?.rows?.[0];
    return Result.ok({ workItem: row ? mapKnowledgeGapRow(row) : null });
  }

  async function releaseKnowledgeGapResearch({ id, releasedAt, reason = "" } = {}) {
    const result = await query(`
      UPDATE wiki_knowledge_gap_work_items
      SET status = 'open',
          next_action = 'research_evidence',
          automatic_attempts = GREATEST(0, automatic_attempts - 1),
          next_action_at = $2,
          data = data || jsonb_build_object('lastQueueError', $3::text),
          updated_at = $2
      WHERE id = $1
        AND status = 'researching'
      RETURNING *
    `, [id, releasedAt, String(reason || "")]);
    const row = result?.rows?.[0];
    return Result.ok({ workItem: row ? mapKnowledgeGapRow(row) : null });
  }

  return {
    claimKnowledgeGapResearch,
    completeKnowledgeGapResearch,
    listKnowledgeGapWorkItems,
    releaseKnowledgeGapResearch,
    upsertKnowledgeGapWorkItem
  };
}

function mapKnowledgeGapRow(row = {}) {
  return {
    id: row.id || "",
    fingerprint: row.fingerprint || "",
    kind: row.kind || "qa_evidence_gap",
    status: row.status || "open",
    severity: row.severity || "medium",
    entryId: row.entry_id || "",
    question: row.question || "",
    intents: jsonArray(row.intents),
    evidenceRequirements: jsonArray(row.evidence_requirements),
    missingEvidence: jsonArray(row.missing_evidence),
    triggerReason: row.trigger_reason || "",
    nextAction: row.next_action || "",
    occurrences: Number(row.occurrences || 0),
    automaticAttempts: Number(row.automatic_attempts || 0),
    escalationLevel: row.escalation_level || "none",
    firstSeenAt: iso(row.first_seen_at),
    lastSeenAt: iso(row.last_seen_at),
    nextActionAt: iso(row.next_action_at),
    data: jsonObject(row.data),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at)
  };
}

function jsonArray(value) {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function jsonObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function iso(value) {
  return value ? new Date(value).toISOString() : "";
}

module.exports = {
  createPostgresKnowledgeGapStore,
  mapKnowledgeGapRow
};
