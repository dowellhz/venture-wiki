"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const {
  createPostgresRelatedContentRecommendationRepository
} = require("./postgres-related-content-recommendation-repository.js");

function createPostgresContentRecommendationRepository({ postgresWikiStore } = {}) {
  const relatedContentRepository = createPostgresRelatedContentRecommendationRepository({
    postgresWikiStore
  });
  return {
    claimTasks: (options) => claimTasks(postgresWikiStore, options),
    completeTask: (taskId, data) => completeTask(postgresWikiStore, taskId, data),
    enqueueTask: (task) => enqueueTask(postgresWikiStore, task),
    failTask: (taskId, options) => failTask(postgresWikiStore, taskId, options),
    enqueueMissingTasks: (options) => enqueueMissingTasks(postgresWikiStore, options),
    invalidateSubject: (options) => invalidateSubject(postgresWikiStore, options),
    publishGeneration: (generation, results) => publishGeneration(
      postgresWikiStore,
      generation,
      results
    ),
    ...relatedContentRepository,
    readCurrentGeneration: (options) => readCurrentGeneration(postgresWikiStore, options)
  };
}

async function readCurrentGeneration(postgresWikiStore, {
    recommendationType,
    subjectRefType,
    subjectRefId,
    limit = 10
  } = {}) {
    if (!postgresWikiStore?.query) return null;
    const result = await postgresWikiStore.query(`
      SELECT generation.*,
        EXISTS (
          SELECT 1
          FROM content_recommendation_tasks task
          WHERE task.recommendation_type = generation.recommendation_type
            AND task.subject_ref_type = generation.subject_ref_type
            AND task.subject_ref_id = generation.subject_ref_id
            AND task.status IN ('pending', 'running', 'failed')
        ) AS rebuild_pending,
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', item.id,
            'candidateRefType', item.candidate_ref_type,
            'candidateRefId', item.candidate_ref_id,
            'rank', item.rank,
            'score', item.score,
            'displayPercent', item.display_percent,
            'reasons', item.reasons,
            'data', item.data
          ) ORDER BY item.rank, item.id)
          FROM (
            SELECT *
            FROM content_recommendation_results
            WHERE generation_id = generation.id
            ORDER BY rank, id
            LIMIT $4
          ) item
        ), '[]'::jsonb) AS results
      FROM content_recommendation_generations generation
      WHERE generation.recommendation_type = $1
        AND generation.subject_ref_type = $2
        AND generation.subject_ref_id = $3
        AND generation.status = 'current'
      LIMIT 1
    `, [
      clean(recommendationType),
      clean(subjectRefType),
      clean(subjectRefId),
      safeLimit(limit)
    ]);
    return mapGeneration(result.rows?.[0]);
  }

async function publishGeneration(postgresWikiStore, generation = {}, results = []) {
    if (!postgresWikiStore?.withClient) {
      return Result.fail("content recommendation repository requires Postgres");
    }
    return postgresWikiStore.withClient((client) => withTransaction(client, async (tx) => {
      await tx.query(`
        SELECT pg_advisory_xact_lock(hashtext($1))
      `, [generationLockKey(generation)]);
      await tx.query(`
        UPDATE content_recommendation_generations
        SET status = 'retired', invalidated_at = $4, updated_at = now()
        WHERE recommendation_type = $1
          AND subject_ref_type = $2
          AND subject_ref_id = $3
          AND status = 'current'
      `, [
        generation.recommendationType,
        generation.subjectRefType,
        generation.subjectRefId,
        generation.generatedAt
      ]);
      await tx.query(`
        INSERT INTO content_recommendation_generations
          (id, recommendation_type, subject_ref_type, subject_ref_id, algorithm_version,
           subject_revision, corpus_version, feedback_revision, status, generated_at,
           expires_at, data)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'current', $9, $10, $11::jsonb)
      `, [
        generation.id,
        generation.recommendationType,
        generation.subjectRefType,
        generation.subjectRefId,
        generation.algorithmVersion || "",
        generation.subjectRevision || "",
        generation.corpusVersion || "",
        generation.feedbackRevision || "",
        generation.generatedAt,
        generation.expiresAt || null,
        JSON.stringify(generation.data || {})
      ]);
      for (const item of results) {
        await tx.query(`
          INSERT INTO content_recommendation_results
            (id, generation_id, candidate_ref_type, candidate_ref_id, rank, score,
             display_percent, reasons, data)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)
        `, [
          item.id,
          generation.id,
          item.candidateRefType,
          item.candidateRefId,
          item.rank,
          item.score ?? null,
          item.displayPercent ?? null,
          JSON.stringify(item.reasons || []),
          JSON.stringify(item.data || {})
        ]);
      }
      return Result.ok({ generationId: generation.id, resultCount: results.length });
    }));
  }

async function enqueueTask(postgresWikiStore, task = {}) {
    if (!postgresWikiStore?.query) {
      return Result.fail("content recommendation repository requires Postgres");
    }
    const result = await postgresWikiStore.query(`
      INSERT INTO content_recommendation_tasks
        (id, recommendation_type, subject_ref_type, subject_ref_id, requested_revision,
         status, next_attempt_at, error, data)
      VALUES ($1, $2, $3, $4, $5, 'pending', now(), '', $6::jsonb)
      ON CONFLICT (recommendation_type, subject_ref_type, subject_ref_id) DO UPDATE SET
        requested_revision = CASE
          WHEN EXCLUDED.requested_revision <> ''
          THEN EXCLUDED.requested_revision
          ELSE content_recommendation_tasks.requested_revision
        END,
        status = CASE
          WHEN content_recommendation_tasks.status = 'running'
          THEN content_recommendation_tasks.status
          ELSE 'pending'
        END,
        next_attempt_at = CASE
          WHEN content_recommendation_tasks.status = 'running'
          THEN content_recommendation_tasks.next_attempt_at
          ELSE now()
        END,
        error = '',
        data = content_recommendation_tasks.data
          || EXCLUDED.data
          || CASE
            WHEN content_recommendation_tasks.status = 'running'
            THEN '{"requeue":true}'::jsonb
            ELSE '{}'::jsonb
          END,
        updated_at = now()
      RETURNING *
    `, [
      task.id,
      task.recommendationType,
      task.subjectRefType,
      task.subjectRefId,
      task.requestedRevision || "",
      JSON.stringify(task.data || {})
    ]);
    return Result.ok({ task: mapTask(result.rows?.[0]) });
  }

async function claimTasks(postgresWikiStore, { limit = 10 } = {}) {
    if (!postgresWikiStore?.withClient) return [];
    return postgresWikiStore.withClient((client) => withTransaction(client, async (tx) => {
      const result = await tx.query(`
        WITH selected AS (
          SELECT id
          FROM content_recommendation_tasks
          WHERE status IN ('pending', 'failed')
            AND COALESCE(next_attempt_at, now()) <= now()
          ORDER BY updated_at, id
          FOR UPDATE SKIP LOCKED
          LIMIT $1
        )
        UPDATE content_recommendation_tasks task
        SET status = 'running', attempts = attempts + 1, updated_at = now()
        FROM selected
        WHERE task.id = selected.id
        RETURNING task.*
      `, [Math.max(1, Math.min(Number(limit || 10), 50))]);
      return (result.rows || []).map(mapTask);
    }));
  }

async function completeTask(postgresWikiStore, taskId, data = {}) {
    await postgresWikiStore.query(`
      UPDATE content_recommendation_tasks
      SET status = CASE
            WHEN COALESCE(data->>'requeue', 'false') = 'true' THEN 'pending'
            ELSE 'completed'
          END,
          next_attempt_at = CASE
            WHEN COALESCE(data->>'requeue', 'false') = 'true' THEN now()
            ELSE NULL
          END,
          error = '',
          data = (data - 'requeue') || $2::jsonb,
          updated_at = now()
      WHERE id = $1
    `, [clean(taskId), JSON.stringify(data || {})]);
    return Result.ok({ taskId });
  }

async function failTask(
  postgresWikiStore,
  taskId,
  { error = "", nextAttemptAt = null, terminal = false } = {}
) {
    await postgresWikiStore.query(`
      UPDATE content_recommendation_tasks
      SET status = $2, next_attempt_at = $3, error = $4, updated_at = now()
      WHERE id = $1
    `, [clean(taskId), terminal ? "dead_letter" : "failed", nextAttemptAt, clean(error)]);
    return Result.ok({ taskId, terminal });
  }

async function invalidateSubject(
  postgresWikiStore,
  { subjectRefType, subjectRefId, recommendationTypes = [] } = {}
) {
    const types = recommendationTypes.map(clean).filter(Boolean);
    const result = await postgresWikiStore.query(`
      UPDATE content_recommendation_generations
      SET status = 'retired', invalidated_at = now(), updated_at = now()
      WHERE subject_ref_type = $1
        AND subject_ref_id = $2
        AND status = 'current'
        AND (cardinality($3::text[]) = 0 OR recommendation_type = ANY($3::text[]))
      RETURNING id
    `, [clean(subjectRefType), clean(subjectRefId), types]);
    return Result.ok({ invalidated: result.rows?.length || 0 });
  }

async function enqueueMissingTasks(postgresWikiStore, {
    recommendationType,
    subjectRefType,
    algorithmVersion = "",
    limit = 500,
    subjectKind = "company",
    corpusVersion = ""
  } = {}) {
    const sourceSql = subjectRefType === "us_company"
      ? `
        SELECT id, COALESCE(updated_at::text, '') AS revision
        FROM wiki_us_companies
        WHERE status IN ('已发布', 'published', 'active')
      `
      : subjectKind === "report"
        ? `
          SELECT id, COALESCE(NULLIF(content_hash, ''), updated_at::text, '') AS revision
          FROM wiki_entries
          WHERE status = '已发布'
            AND entry_type = '行业'
            AND COALESCE(data->>'renderMode', '') = 'markdown'
        `
        : subjectKind === "brief"
          ? `
            SELECT id, COALESCE(NULLIF(content_hash, ''), updated_at::text, '') AS revision
            FROM wiki_entries
            WHERE status = '已发布' AND entry_type = '速递'
          `
          : `
        SELECT id, COALESCE(NULLIF(content_hash, ''), updated_at::text, '') AS revision
        FROM wiki_entries
        WHERE status = '已发布' AND entry_type = '公司'
      `;
    const result = await postgresWikiStore.query(`
      WITH subjects AS (
        ${sourceSql}
      ),
      missing AS (
        SELECT subject.id, subject.revision
        FROM subjects subject
        LEFT JOIN content_recommendation_generations generation
          ON generation.recommendation_type = $1
         AND generation.subject_ref_type = $2
         AND generation.subject_ref_id = subject.id
         AND generation.status = 'current'
        WHERE generation.id IS NULL
           OR generation.algorithm_version <> $3
           OR generation.subject_revision <> subject.revision
           OR generation.expires_at <= now()
           OR ($5 <> '' AND generation.corpus_version <> $5)
        ORDER BY subject.id
        LIMIT $4
      )
      INSERT INTO content_recommendation_tasks
        (id, recommendation_type, subject_ref_type, subject_ref_id, requested_revision,
         status, next_attempt_at, error, data)
      SELECT
        'recommendation_task_' || substr(md5($1 || ':' || $2 || ':' || missing.id), 1, 24),
        $1, $2, missing.id, missing.revision, 'pending', now(), '',
        '{"reason":"reconciliation"}'::jsonb
      FROM missing
      ON CONFLICT (recommendation_type, subject_ref_type, subject_ref_id) DO UPDATE SET
        requested_revision = EXCLUDED.requested_revision,
        status = CASE
          WHEN content_recommendation_tasks.status = 'running'
          THEN content_recommendation_tasks.status
          ELSE 'pending'
        END,
        next_attempt_at = CASE
          WHEN content_recommendation_tasks.status = 'running'
          THEN content_recommendation_tasks.next_attempt_at
          ELSE now()
        END,
        error = '',
        updated_at = now()
      RETURNING id
    `, [
      clean(recommendationType),
      clean(subjectRefType),
      clean(algorithmVersion),
      Math.max(1, Math.min(Number(limit || 500), 5000)),
      clean(corpusVersion)
    ]);
    return Result.ok({ enqueued: result.rows?.length || 0 });
  }

function mapGeneration(row) {
  if (!row?.id) return null;
  return {
    id: row.id,
    recommendationType: row.recommendation_type,
    subjectRefType: row.subject_ref_type,
    subjectRefId: row.subject_ref_id,
    algorithmVersion: row.algorithm_version || "",
    subjectRevision: row.subject_revision || "",
    corpusVersion: row.corpus_version || "",
    feedbackRevision: row.feedback_revision || "",
    status: row.status || "",
    generatedAt: row.generated_at,
    expiresAt: row.expires_at,
    invalidatedAt: row.invalidated_at,
    rebuildPending: row.rebuild_pending === true,
    data: row.data || {},
    results: Array.isArray(row.results) ? row.results : []
  };
}

function mapTask(row) {
  if (!row?.id) return null;
  return {
    id: row.id,
    recommendationType: row.recommendation_type,
    subjectRefType: row.subject_ref_type,
    subjectRefId: row.subject_ref_id,
    requestedRevision: row.requested_revision || "",
    status: row.status || "",
    attempts: Number(row.attempts || 0),
    nextAttemptAt: row.next_attempt_at,
    error: row.error || "",
    data: row.data || {}
  };
}

function generationLockKey(value = {}) {
  return [
    clean(value.recommendationType),
    clean(value.subjectRefType),
    clean(value.subjectRefId)
  ].join(":");
}

function clean(value) {
  return String(value || "").trim();
}

function safeLimit(value) {
  return Math.max(1, Math.min(Number(value || 10), 100));
}

module.exports = {
  createPostgresContentRecommendationRepository,
  generationLockKey,
  mapGeneration,
  mapTask
};
