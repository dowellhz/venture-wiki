"use strict";

const { Result } = require("../../../shared/result.js");

const {
  createProjectionTaskLifecycleRepository,
  mapTaskRow
} = require("./postgres-relation-projection-task-lifecycle-repository.js");

function createPostgresRelationProjectionTaskRepository({ postgresWikiStore } = {}) {
  const lifecycleRepository = createProjectionTaskLifecycleRepository({ postgresWikiStore });
  return {
    ...lifecycleRepository,
    enqueueMissingContentConnectionTasks: (options) => enqueueMissingContentConnectionTasks(postgresWikiStore, options),
    enqueueIncomingContentConnectionTasks: (options) => enqueueIncomingContentConnectionTasks(postgresWikiStore, options),
    enqueueMissingEntryExtractionTasks: (options) => enqueueMissingEntryExtractionTasks(postgresWikiStore, options),
    enqueueMissingEntryProjectionTasks: (options) => enqueueMissingEntryProjectionTasks(postgresWikiStore, options),
    enqueueMissingUsCompanyProjectionTasks: (options) => enqueueMissingUsCompanyProjectionTasks(postgresWikiStore, options),
    enqueueMissingResearchGraphProjectionTasks: (options) => enqueueMissingResearchGraphProjectionTasks(postgresWikiStore, options),
    listEntryIds: (options) => listEntryIds(postgresWikiStore, options)
  };
}

async function enqueueMissingEntryProjectionTasks(postgresWikiStore, {
    limit = 500,
    projectorKeys = [],
    projectionVersion = ""
  } = {}) {
    const safeLimit = Math.max(1, Math.min(Number(limit || 500), 5000));
    const requiredProjectorKeys = Array.from(new Set((Array.isArray(projectorKeys) ? projectorKeys : [])
      .map((value) => String(value || "").trim())
      .filter(Boolean)));
    if (!requiredProjectorKeys.length) {
      return Result.fail("authoritative projector keys are required");
    }
    const result = await postgresWikiStore.query(`
      WITH missing AS (
        SELECT entry.id, entry.content_hash
        FROM wiki_entries entry
        LEFT JOIN content_relation_projection_runs run
          ON run.owner_type = 'wiki_entry'
         AND run.owner_id = entry.id
         AND run.projector_key = ANY($3::text[])
        GROUP BY entry.id, entry.content_hash, entry.updated_at
        HAVING COUNT(run.id) FILTER (
          WHERE run.status = 'completed'
            AND run.projected_at >= COALESCE(entry.updated_at, '-infinity'::timestamptz)
            AND ($2 = '' OR COALESCE(run.data->>'projectionVersion', '') = $2)
        ) < cardinality($3::text[])
        ORDER BY entry.updated_at DESC NULLS LAST, entry.id
        LIMIT $1
      )
      INSERT INTO content_relation_projection_tasks
        (id, owner_type, owner_id, projector_key, source_revision, status, attempts,
         next_attempt_at, error, data, created_at, updated_at)
      SELECT
        'crt_' || substr(md5('wiki_entry:' || missing.id || ':authoritative_entry_v1'), 1, 20),
        'wiki_entry',
        missing.id,
        'authoritative_entry_v1',
        COALESCE(missing.content_hash, ''),
        'pending',
        0,
        now(),
        '',
        '{"source":"reconciliation","modelBudgetVersion":1,"localModelBudgetVersion":1}'::jsonb,
        now(),
        now()
      FROM missing
      ON CONFLICT (owner_type, owner_id, projector_key) DO UPDATE SET
        source_revision = EXCLUDED.source_revision,
        status = 'pending',
        attempts = CASE
          WHEN content_relation_projection_tasks.source_revision = EXCLUDED.source_revision
            THEN content_relation_projection_tasks.attempts
          ELSE 0
        END,
        next_attempt_at = now(),
        error = '',
        data = content_relation_projection_tasks.data || (EXCLUDED.data - 'modelBudgetVersion' - 'localModelBudgetVersion'),
        updated_at = now()
      WHERE content_relation_projection_tasks.status = 'completed'
         OR (content_relation_projection_tasks.status = 'dead_letter'
           AND content_relation_projection_tasks.source_revision <> EXCLUDED.source_revision)
      RETURNING id, owner_id
    `, [safeLimit, String(projectionVersion || "").trim(), requiredProjectorKeys]);
    return Result.ok({
      enqueued: result.rows?.length || 0,
      ownerIds: (result.rows || []).map((row) => row.owner_id)
    });
  }

async function enqueueMissingEntryExtractionTasks(
  postgresWikiStore,
  { limit = 500, extractorVersion = "" } = {}
) {
    const safeLimit = Math.max(1, Math.min(Number(limit || 500), 5000));
    const result = await postgresWikiStore.query(`
      WITH missing AS (
        SELECT entry.id, entry.content_hash
        FROM wiki_entries entry
        LEFT JOIN content_relation_projection_runs run
          ON run.owner_type = 'wiki_entry'
         AND run.owner_id = entry.id
         AND run.projector_key = 'ai_relation_extraction_v1'
        WHERE (entry.entry_type = '行业'
          AND COALESCE(entry.data->>'renderMode', '') = 'markdown')
          OR entry.entry_type = '公司'
        GROUP BY entry.id, entry.content_hash, entry.updated_at
        HAVING COUNT(run.id) FILTER (
          WHERE run.status = 'completed'
            AND run.projected_at >= COALESCE(entry.updated_at, '-infinity'::timestamptz)
            AND ($2 = '' OR COALESCE(run.data->>'extractorVersion', '') = $2)
        ) = 0
        ORDER BY entry.updated_at DESC NULLS LAST, entry.id
        LIMIT $1
      )
      INSERT INTO content_relation_projection_tasks
        (id, owner_type, owner_id, projector_key, source_revision, status, attempts,
         next_attempt_at, error, data, created_at, updated_at)
      SELECT
        'crt_' || substr(md5('wiki_entry:' || missing.id || ':ai_relation_extraction_v1'), 1, 20),
        'wiki_entry', missing.id, 'ai_relation_extraction_v1',
        COALESCE(missing.content_hash, ''), 'pending', 0, now(), '',
        '{"source":"reconciliation","modelBudgetVersion":1,"localModelBudgetVersion":1}'::jsonb, now(), now()
      FROM missing
      ON CONFLICT (owner_type, owner_id, projector_key) DO UPDATE SET
        source_revision = EXCLUDED.source_revision,
        status = 'pending',
        attempts = CASE
          WHEN content_relation_projection_tasks.source_revision = EXCLUDED.source_revision
            THEN content_relation_projection_tasks.attempts
          ELSE 0
        END,
        next_attempt_at = now(),
        error = '',
        data = content_relation_projection_tasks.data || (EXCLUDED.data - 'modelBudgetVersion' - 'localModelBudgetVersion'),
        updated_at = now()
      WHERE content_relation_projection_tasks.status = 'completed'
         OR (content_relation_projection_tasks.status = 'dead_letter'
           AND content_relation_projection_tasks.source_revision <> EXCLUDED.source_revision)
      RETURNING id, owner_id
    `, [safeLimit, String(extractorVersion || "").trim()]);
    return Result.ok({
      enqueued: result.rows?.length || 0,
      ownerIds: (result.rows || []).map((row) => row.owner_id)
    });
  }

async function enqueueMissingContentConnectionTasks(
  postgresWikiStore,
  { limit = 500, plannerVersion = "" } = {}
) {
    const safeLimit = Math.max(1, Math.min(Number(limit || 500), 5000));
    const result = await postgresWikiStore.query(`
      WITH missing AS (
        SELECT entry.id, entry.content_hash
        FROM wiki_entries entry
        LEFT JOIN content_relation_projection_runs run
          ON run.owner_type = 'wiki_entry'
         AND run.owner_id = entry.id
         AND run.projector_key = 'content_connection_planner_v1'
        WHERE entry.status = '已发布'
          AND (entry.entry_type = '速递'
            OR (entry.entry_type = '行业'
              AND COALESCE(entry.data->>'renderMode', '') = 'markdown'))
        GROUP BY entry.id, entry.content_hash, entry.updated_at
        HAVING (
          COUNT(run.id) FILTER (
          WHERE run.status = 'completed'
            AND run.source_revision = COALESCE(entry.content_hash, '')
            AND ($2 = '' OR COALESCE(run.data->>'plannerVersion', '') = $2)
          ) = 0
          OR EXISTS (
            SELECT 1
            FROM content_relation_assertions stale
            JOIN content_relation_nodes target_node ON target_node.id = stale.object_node_id
            JOIN wiki_entries target_entry
              ON target_entry.id = target_node.canonical_ref_id
             AND target_node.canonical_ref_type = 'wiki_entry'
            WHERE stale.owner_type = 'wiki_entry'
              AND stale.owner_id = entry.id
              AND stale.projector_key = 'content_connection_planner_v1'
              AND stale.lifecycle_status = 'active'
              AND COALESCE(stale.data->>'targetEntryRevision', '')
                <> COALESCE(target_entry.content_hash, '')
          )
        )
        ORDER BY entry.updated_at DESC NULLS LAST, entry.id
        LIMIT $1
      )
      INSERT INTO content_relation_projection_tasks
        (id, owner_type, owner_id, projector_key, source_revision, status, attempts,
         next_attempt_at, error, data, created_at, updated_at)
      SELECT
        'crt_' || substr(md5('wiki_entry:' || missing.id || ':content_connection_planner_v1'), 1, 20),
        'wiki_entry', missing.id, 'content_connection_planner_v1',
        COALESCE(missing.content_hash, ''), 'pending', 0, now(), '',
        '{"source":"reconciliation","modelBudgetVersion":1,"localModelBudgetVersion":1}'::jsonb, now(), now()
      FROM missing
      ON CONFLICT (owner_type, owner_id, projector_key) DO UPDATE SET
        source_revision = EXCLUDED.source_revision,
        status = 'pending',
        attempts = CASE
          WHEN content_relation_projection_tasks.source_revision = EXCLUDED.source_revision
            THEN content_relation_projection_tasks.attempts
          ELSE 0
        END,
        next_attempt_at = now(),
        error = '',
        data = content_relation_projection_tasks.data || (EXCLUDED.data - 'modelBudgetVersion' - 'localModelBudgetVersion'),
        updated_at = now()
      WHERE content_relation_projection_tasks.status = 'completed'
         OR (content_relation_projection_tasks.status = 'dead_letter'
           AND content_relation_projection_tasks.source_revision <> EXCLUDED.source_revision)
      RETURNING id, owner_id
    `, [safeLimit, String(plannerVersion || "").trim()]);
    return Result.ok({
      enqueued: result.rows?.length || 0,
      ownerIds: (result.rows || []).map((row) => row.owner_id)
    });
  }

async function enqueueIncomingContentConnectionTasks(
  postgresWikiStore,
  { targetEntryId, limit = 100 } = {}
) {
    const id = String(targetEntryId || "").trim();
    if (!id) return Result.fail("targetEntryId is required");
    const result = await postgresWikiStore.query(`
      WITH owners AS (
        SELECT DISTINCT assertion.owner_id, entry.content_hash
        FROM content_relation_assertions assertion
        JOIN content_relation_nodes target ON target.id = assertion.object_node_id
        JOIN wiki_entries entry ON entry.id = assertion.owner_id
        WHERE assertion.owner_type = 'wiki_entry'
          AND assertion.projector_key = 'content_connection_planner_v1'
          AND assertion.lifecycle_status = 'active'
          AND target.canonical_ref_type = 'wiki_entry'
          AND target.canonical_ref_id = $1
          AND entry.status = '已发布'
        ORDER BY assertion.owner_id
        LIMIT $2
      )
      INSERT INTO content_relation_projection_tasks
        (id, owner_type, owner_id, projector_key, source_revision, status, attempts,
         next_attempt_at, error, data, created_at, updated_at)
      SELECT
        'crt_' || substr(md5('wiki_entry:' || owners.owner_id || ':content_connection_planner_v1'), 1, 20),
        'wiki_entry', owners.owner_id, 'content_connection_planner_v1',
        COALESCE(owners.content_hash, ''), 'pending', 0, now(), '',
        jsonb_build_object('source', 'target_revision_changed', 'targetEntryId', $1, 'modelBudgetVersion', 1, 'localModelBudgetVersion', 1),
        now(), now()
      FROM owners
      ON CONFLICT (owner_type, owner_id, projector_key) DO UPDATE SET
        source_revision = EXCLUDED.source_revision,
        status = 'pending',
        attempts = 0,
        next_attempt_at = now(),
        error = '',
        data = content_relation_projection_tasks.data || (EXCLUDED.data - 'modelBudgetVersion' - 'localModelBudgetVersion'),
        updated_at = now()
      WHERE content_relation_projection_tasks.status = 'completed'
      RETURNING id, owner_id
    `, [id, Math.max(1, Math.min(Number(limit || 100), 500))]);
    return Result.ok({
      enqueued: result.rows?.length || 0,
      ownerIds: (result.rows || []).map((row) => row.owner_id)
    });
  }

async function enqueueMissingUsCompanyProjectionTasks(postgresWikiStore, { limit = 500 } = {}) {
    const safeLimit = Math.max(1, Math.min(Number(limit || 500), 5000));
    const result = await postgresWikiStore.query(`
      WITH missing AS (
        SELECT company.id, projection.source_revision
        FROM wiki_us_companies company
        LEFT JOIN wiki_us_company_projections projection
          ON projection.company_id = company.id
         AND projection.projection_type = 'funding'
        LEFT JOIN content_relation_projection_runs run
          ON run.owner_type = 'us_company'
         AND run.owner_id = company.id
         AND run.projector_key = 'us_company_funding_v1'
        GROUP BY company.id, company.updated_at, projection.source_revision, projection.updated_at
        HAVING COUNT(run.id) FILTER (
          WHERE run.status = 'completed'
            AND run.projected_at >= GREATEST(
              COALESCE(company.updated_at, '-infinity'::timestamptz),
              COALESCE(projection.updated_at, '-infinity'::timestamptz)
            )
        ) = 0
        ORDER BY company.updated_at DESC NULLS LAST, company.id
        LIMIT $1
      )
      INSERT INTO content_relation_projection_tasks
        (id, owner_type, owner_id, projector_key, source_revision, status, attempts,
         next_attempt_at, error, data, created_at, updated_at)
      SELECT
        'crt_' || substr(md5('us_company:' || missing.id || ':us_company_funding_v1'), 1, 20),
        'us_company', missing.id, 'us_company_funding_v1',
        COALESCE(missing.source_revision, ''), 'pending', 0, now(), '',
        '{"source":"reconciliation","modelBudgetVersion":1,"localModelBudgetVersion":1}'::jsonb, now(), now()
      FROM missing
      ON CONFLICT (owner_type, owner_id, projector_key) DO UPDATE SET
        source_revision = EXCLUDED.source_revision,
        status = 'pending',
        attempts = CASE
          WHEN content_relation_projection_tasks.source_revision = EXCLUDED.source_revision
            THEN content_relation_projection_tasks.attempts
          ELSE 0
        END,
        next_attempt_at = now(),
        error = '',
        data = content_relation_projection_tasks.data || (EXCLUDED.data - 'modelBudgetVersion' - 'localModelBudgetVersion'),
        updated_at = now()
      WHERE content_relation_projection_tasks.status = 'completed'
         OR (content_relation_projection_tasks.status = 'dead_letter'
           AND content_relation_projection_tasks.source_revision <> EXCLUDED.source_revision)
      RETURNING id, owner_id
    `, [safeLimit]);
    return Result.ok({
      enqueued: result.rows?.length || 0,
      ownerIds: (result.rows || []).map((row) => row.owner_id)
    });
  }

async function enqueueMissingResearchGraphProjectionTasks(postgresWikiStore, { limit = 500 } = {}) {
    const safeLimit = Math.max(1, Math.min(Number(limit || 500), 5000));
    const result = await postgresWikiStore.query(`
      WITH missing AS (
        SELECT entry.id, entry.content_hash
        FROM wiki_entries entry
        LEFT JOIN research_graph_nodes graph
          ON graph.node_type = 'report'
         AND graph.entry_id = entry.id
        WHERE entry.entry_type = '行业'
          AND COALESCE(entry.data->>'renderMode', '') = 'markdown'
          AND (graph.id IS NULL OR graph.updated_at < entry.updated_at)
        ORDER BY entry.updated_at DESC NULLS LAST, entry.id
        LIMIT $1
      )
      INSERT INTO content_relation_projection_tasks
        (id, owner_type, owner_id, projector_key, source_revision, status, attempts,
         next_attempt_at, error, data, created_at, updated_at)
      SELECT
        'crt_' || substr(md5('wiki_entry:' || missing.id || ':industry_research_graph_v1'), 1, 20),
        'wiki_entry', missing.id, 'industry_research_graph_v1',
        COALESCE(missing.content_hash, ''), 'pending', 0, now(), '',
        '{"source":"reconciliation","modelBudgetVersion":1,"localModelBudgetVersion":1}'::jsonb, now(), now()
      FROM missing
      ON CONFLICT (owner_type, owner_id, projector_key) DO UPDATE SET
        source_revision = EXCLUDED.source_revision,
        status = 'pending',
        attempts = CASE
          WHEN content_relation_projection_tasks.source_revision = EXCLUDED.source_revision
            THEN content_relation_projection_tasks.attempts
          ELSE 0
        END,
        next_attempt_at = now(),
        error = '',
        data = content_relation_projection_tasks.data || (EXCLUDED.data - 'modelBudgetVersion' - 'localModelBudgetVersion'),
        updated_at = now()
      WHERE content_relation_projection_tasks.status = 'completed'
         OR (content_relation_projection_tasks.status = 'dead_letter'
           AND content_relation_projection_tasks.source_revision <> EXCLUDED.source_revision)
      RETURNING id, owner_id
    `, [safeLimit]);
    return Result.ok({
      enqueued: result.rows?.length || 0,
      ownerIds: (result.rows || []).map((row) => row.owner_id)
    });
  }

async function listEntryIds(postgresWikiStore, { limit = 1000, offset = 0, entryType = "" } = {}) {
    const result = await postgresWikiStore.query(`
      SELECT id
      FROM wiki_entries
      WHERE ($3 = '' OR entry_type = $3)
      ORDER BY updated_at DESC NULLS LAST, id
      LIMIT $1 OFFSET $2
    `, [
      Math.max(1, Math.min(Number(limit || 1000), 5000)),
      Math.max(0, Number(offset || 0)),
      String(entryType || "").trim()
    ]);
    return (result.rows || []).map((row) => row.id).filter(Boolean);
  }

module.exports = {
  createPostgresRelationProjectionTaskRepository,
  mapTaskRow
};
