"use strict";

function createPostgresPersonDuplicateReviewStore({ query } = {}) {
  if (typeof query !== "function") throw new Error("query is required");

  async function readState({ resolvedLimit = 500 } = {}) {
    const result = await query(`
      WITH latest_run AS (
        SELECT *
        FROM wiki_person_duplicate_review_runs
        ORDER BY finished_at DESC, run_id DESC
        LIMIT 1
      ), pending AS (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'pairKey', pair_key,
          'left', left_person,
          'right', right_person,
          'decision', decision,
          'reviewReason', review_reason
        ) ORDER BY updated_at DESC, pair_key), '[]'::jsonb) AS items
        FROM wiki_person_duplicate_review_items
        WHERE status = 'pending'
      ), resolved AS (
        SELECT COALESCE(jsonb_agg(item ORDER BY resolved_at, pair_key), '[]'::jsonb) AS items
        FROM (
          SELECT jsonb_build_object(
            'pairKey', pair_key,
            'action', resolution_action,
            'actor', resolved_by,
            'resolvedAt', resolved_at,
            'leftId', left_person->>'id',
            'rightId', right_person->>'id',
            'leftTitle', left_person->>'title',
            'rightTitle', right_person->>'title',
            'decision', decision,
            'mergeResult', NULLIF(resolution->'mergeResult', 'null'::jsonb)
          ) AS item, resolved_at, pair_key
          FROM wiki_person_duplicate_review_items
          WHERE status = 'resolved'
          ORDER BY resolved_at DESC, pair_key DESC
          LIMIT $1
        ) recent
      )
      SELECT latest_run.*, pending.items AS review_queue, resolved.items AS resolved_reviews
      FROM pending
      CROSS JOIN resolved
      LEFT JOIN latest_run ON TRUE
    `, [boundedLimit(resolvedLimit)]);
    return mapState(result.rows?.[0] || {});
  }

  async function writeRun(payload = {}) {
    const runId = requiredString(payload.runId, "runId");
    const finishedAt = requiredDate(payload.lastRunAt, "lastRunAt");
    const reviewQueue = Array.isArray(payload.reviewQueue) ? payload.reviewQueue : [];
    const result = await query(`
      WITH inserted_run AS (
        INSERT INTO wiki_person_duplicate_review_runs (
          run_id, reason, candidate_pairs, summary, results,
          auto_merged, merge_failures, config, finished_at
        ) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, $9)
        ON CONFLICT (run_id) DO NOTHING
        RETURNING run_id
      ), incoming AS (
        SELECT item
        FROM jsonb_array_elements($10::jsonb) AS item
      ), upserted AS (
        INSERT INTO wiki_person_duplicate_review_items (
          pair_key, left_person, right_person, decision, review_reason,
          status, last_run_id, first_seen_at, updated_at
        )
        SELECT
          item->>'pairKey', item->'left', item->'right',
          COALESCE(item->'decision', '{}'::jsonb), COALESCE(item->>'reviewReason', ''),
          'pending', $1, $9, $9
        FROM incoming
        WHERE COALESCE(item->>'pairKey', '') <> ''
        ON CONFLICT (pair_key) DO UPDATE SET
          left_person = EXCLUDED.left_person,
          right_person = EXCLUDED.right_person,
          decision = EXCLUDED.decision,
          review_reason = EXCLUDED.review_reason,
          status = CASE
            WHEN wiki_person_duplicate_review_items.status = 'resolved' THEN 'resolved'
            ELSE 'pending'
          END,
          last_run_id = EXCLUDED.last_run_id,
          updated_at = EXCLUDED.updated_at
        RETURNING pair_key
      ), resolved_input AS (
        SELECT item
        FROM jsonb_array_elements($11::jsonb) AS item
      ), resolved_upsert AS (
        INSERT INTO wiki_person_duplicate_review_items (
          pair_key, left_person, right_person, decision, review_reason,
          status, resolution_action, resolution, last_run_id,
          first_seen_at, updated_at, resolved_at, resolved_by
        )
        SELECT
          item->>'pairKey',
          jsonb_build_object('id', item->>'leftId', 'title', COALESCE(item->>'leftTitle', '')),
          jsonb_build_object('id', item->>'rightId', 'title', COALESCE(item->>'rightTitle', '')),
          COALESCE(item->'decision', '{}'::jsonb), '', 'resolved',
          item->>'action', jsonb_build_object('mergeResult', item->'mergeResult'),
          $1, COALESCE((item->>'resolvedAt')::timestamptz, $9), $9,
          COALESCE((item->>'resolvedAt')::timestamptz, $9), COALESCE(item->>'actor', 'migration')
        FROM resolved_input
        WHERE COALESCE(item->>'pairKey', '') <> ''
          AND item->>'action' IN ('merge', 'keep_separate')
        ON CONFLICT (pair_key) DO UPDATE SET
          status = 'resolved',
          resolution_action = EXCLUDED.resolution_action,
          resolution = EXCLUDED.resolution,
          last_run_id = EXCLUDED.last_run_id,
          updated_at = EXCLUDED.updated_at,
          resolved_at = EXCLUDED.resolved_at,
          resolved_by = EXCLUDED.resolved_by
        RETURNING pair_key
      ), superseded AS (
        UPDATE wiki_person_duplicate_review_items existing
        SET status = 'superseded', updated_at = $9
        WHERE existing.status = 'pending'
          AND NOT EXISTS (
            SELECT 1 FROM incoming WHERE incoming.item->>'pairKey' = existing.pair_key
          )
        RETURNING pair_key
      )
      SELECT
        EXISTS(SELECT 1 FROM inserted_run) AS inserted,
        (SELECT COUNT(*)::integer FROM upserted) AS pending_count,
        (SELECT COUNT(*)::integer FROM resolved_upsert) AS resolved_count,
        (SELECT COUNT(*)::integer FROM superseded) AS superseded_count
    `, [
      runId,
      String(payload.lastReason || "scheduled"),
      Math.max(0, Number(payload.candidatePairs || 0)),
      json(payload.summary || {}),
      json(payload.results || []),
      json(payload.autoMerged || []),
      json(payload.mergeFailures || []),
      json(runConfig(payload)),
      finishedAt,
      json(reviewQueue),
      json(normalizeResolvedReviews(payload.resolvedReviews))
    ]);
    return { ok: true, ...(result.rows?.[0] || {}) };
  }

  async function resolveReview({ pairKey, action, actor, resolvedAt, mergeResult = null } = {}) {
    const result = await query(`
      UPDATE wiki_person_duplicate_review_items
      SET status = 'resolved',
          resolution_action = $2,
          resolution = jsonb_build_object('mergeResult', $3::jsonb),
          resolved_by = $4,
          resolved_at = $5,
          updated_at = $5
      WHERE pair_key = $1 AND status = 'pending'
      RETURNING pair_key
    `, [
      requiredString(pairKey, "pairKey"),
      requiredAction(action),
      json(mergeResult),
      requiredString(actor, "actor"),
      requiredDate(resolvedAt, "resolvedAt")
    ]);
    return result.rowCount === 1
      ? { ok: true, pairKey: result.rows[0].pair_key }
      : { ok: false, conflict: true, error: "Review item is no longer pending" };
  }

  return Object.freeze({ readState, resolveReview, writeRun });
}

function mapState(row = {}) {
  if (!row.run_id) {
    return {
      reviewQueue: Array.isArray(row.review_queue) ? row.review_queue : [],
      resolvedReviews: Array.isArray(row.resolved_reviews) ? row.resolved_reviews : []
    };
  }
  const config = row.config || {};
  return {
    runId: row.run_id,
    enabled: config.enabled,
    lastRunAt: dateString(row.finished_at),
    lastReason: row.reason,
    intervalMs: config.intervalMs,
    maxPairs: config.maxPairs,
    autoApplyEnabled: config.autoApplyEnabled,
    autoApplyThreshold: config.autoApplyThreshold,
    candidatePairs: Number(row.candidate_pairs || 0),
    summary: {
      ...(row.summary || {}),
      queuedForReview: Array.isArray(row.review_queue) ? row.review_queue.length : 0
    },
    results: Array.isArray(row.results) ? row.results : [],
    autoMerged: Array.isArray(row.auto_merged) ? row.auto_merged : [],
    mergeFailures: Array.isArray(row.merge_failures) ? row.merge_failures : [],
    reviewQueue: Array.isArray(row.review_queue) ? row.review_queue : [],
    resolvedReviews: Array.isArray(row.resolved_reviews) ? row.resolved_reviews : []
  };
}

function runConfig(payload = {}) {
  return {
    enabled: payload.enabled !== false,
    intervalMs: Number(payload.intervalMs || 0),
    maxPairs: Number(payload.maxPairs || 0),
    storeResultLimit: Number(payload.storeResultLimit || 0),
    autoApplyEnabled: payload.autoApplyEnabled === true,
    autoApplyThreshold: Number(payload.autoApplyThreshold || 0)
  };
}

function normalizeResolvedReviews(reviews = []) {
  return (Array.isArray(reviews) ? reviews : []).map((item) => ({
    ...item,
    pairKey: String(item?.pairKey || pairKey(item?.leftId, item?.rightId)).trim(),
    resolvedAt: optionalDate(item?.resolvedAt)
  })).filter((item) => item.pairKey);
}

function pairKey(leftId, rightId) {
  const ids = [leftId, rightId].map((value) => String(value || "").trim()).filter(Boolean).sort();
  return ids.length === 2 ? ids.join("::") : "";
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

function requiredDate(value, label) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(`${label} is invalid`);
  return date.toISOString();
}

function requiredAction(value) {
  const action = String(value || "").trim();
  if (!["merge", "keep_separate"].includes(action)) throw new Error("review action is invalid");
  return action;
}

function boundedLimit(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, 5000) : 500;
}

function json(value) {
  return JSON.stringify(value ?? null);
}

function dateString(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}

function optionalDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

module.exports = { createPostgresPersonDuplicateReviewStore };
