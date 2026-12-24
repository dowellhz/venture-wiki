"use strict";
const { buildLintHealthCounts } = require("../../shared/wiki-lint-health.js");
const { getRuntimeEnvValue } = require("../../shared/runtime-config.js");
const { captureLintSnapshot, writeLintSnapshotRows } = require("./quality/postgres-lint-snapshot-writer.js");
const { withTransaction } = require("../../shared/unit-of-work.js");
const {
  createPostgresLintStateStore,
  readLintCompactStateWithClient,
  writeLintHealthWithClient
} = require("./quality/postgres-lint-state-store.js");

const {
  buildLintStatusResult,
  compactLintScanEntry,
  compactLintScanSource,
  normalizeLintState,
  normalizePositiveInt
} = require("./postgres-lint-utils.js");

function createPostgresLintStore({
  query,
  withClient,
  getPool,
  ensureSchema,
  replaceLintStateWithClient: replaceLintState,
  dateOrNull
} = {}) {
  const lintStoreOptions = { dateOrNull };
  const replaceLint = (client, lintState) => (replaceLintState || replaceLintStateWithClient)(client, lintState, lintStoreOptions);
  const lintStateStore = createPostgresLintStateStore({ query, withClient });
  const readTargetedLintState = entryIds => readTargetedLintStateRecords({ lintStateStore, query }, entryIds);

  async function readLintScanState(options = {}) {
    const pool = await getPool();
    if (!pool) return null;
    await ensureSchema();
    const entryIds = normalizeIds(options.entryIds);
    if (entryIds.length) return readTargetedLintScanState(pool, entryIds);
    const entriesLimit = normalizePositiveInt(options.entryLimit ?? options.entriesLimit ?? getRuntimeEnvValue("WIKI_LINT_SCAN_ENTRY_LIMIT"), 0, 10000);
    const sourcesLimit = normalizePositiveInt(options.sourceLimit ?? options.sourcesLimit ?? getRuntimeEnvValue("WIKI_LINT_SCAN_SOURCE_LIMIT"), 0, 10000);
    const entriesOffset = Math.max(0, Number(options.entryOffset ?? options.entriesOffset) || 0);
    const sourcesOffset = Math.max(0, Number(options.sourceOffset ?? options.sourcesOffset) || 0);
    const [entryRows, sourceRows, counts, lintState] = await Promise.all([
      pool.query(`
        SELECT data, content_hash, revision
        FROM wiki_entries
        ORDER BY title, id
        ${entriesLimit ? "LIMIT $1 OFFSET $2" : (entriesOffset ? "OFFSET $1" : "")}
      `, entriesLimit ? [entriesLimit, entriesOffset] : (entriesOffset ? [entriesOffset] : [])),
      pool.query(`
        SELECT data, content_hash
        FROM wiki_sources_core
        ORDER BY created_at NULLS LAST, id
        ${sourcesLimit ? "LIMIT $1 OFFSET $2" : (sourcesOffset ? "OFFSET $1" : "")}
      `, sourcesLimit ? [sourcesLimit, sourcesOffset] : (sourcesOffset ? [sourcesOffset] : [])),
      Promise.all([
        pool.query("SELECT COUNT(*)::int AS total FROM wiki_entries"),
        pool.query("SELECT COUNT(*)::int AS total FROM wiki_sources_core")
      ]),
      readLintState()
    ]);
    const [entryCount, sourceCount] = counts;
    return {
      entries: (entryRows?.rows || []).map((row) => compactLintScanEntry({ ...row.data, entryRevision: row.revision == null ? undefined : Number(row.revision) }, row.content_hash)).filter(Boolean),
      sources: (sourceRows?.rows || []).map((row) => compactLintScanSource(row.data, row.content_hash)).filter(Boolean),
      ...lintState,
      lintScanPage: {
        entries: {
          returned: entryRows?.rows?.length || 0,
          total: Number(entryCount?.rows?.[0]?.total || 0),
          limit: entriesLimit,
          offset: entriesOffset,
          hasMore: Boolean((entriesOffset + (entryRows?.rows?.length || 0)) < Number(entryCount?.rows?.[0]?.total || 0))
        },
        sources: {
          returned: sourceRows?.rows?.length || 0,
          total: Number(sourceCount?.rows?.[0]?.total || 0),
          limit: sourcesLimit,
          offset: sourcesOffset,
          hasMore: Boolean((sourcesOffset + (sourceRows?.rows?.length || 0)) < Number(sourceCount?.rows?.[0]?.total || 0))
        }
      }
    };
  }

  async function readTargetedLintScanState(pool, entryIds) {
    const [entryRows, sourceRows, lintState] = await Promise.all([
      pool.query("SELECT data, content_hash, revision FROM wiki_entries WHERE id = ANY($1::text[]) ORDER BY title, id", [entryIds]),
      pool.query(`
        SELECT DISTINCT source.id, source.data, source.content_hash
        FROM wiki_sources_core source
        JOIN wiki_entries entry ON source.id IN (
          SELECT jsonb_array_elements_text(COALESCE(entry.data->'sourceIds', '[]'::jsonb))
        )
        WHERE entry.id = ANY($1::text[])
        ORDER BY source.id
      `, [entryIds]),
      readTargetedLintState(entryIds)
    ]);
    return {
      entries: (entryRows?.rows || []).map((row) => compactLintScanEntry({ ...row.data, entryRevision: row.revision == null ? undefined : Number(row.revision) }, row.content_hash)).filter(Boolean),
      sources: (sourceRows?.rows || []).map((row) => compactLintScanSource(row.data, row.content_hash)).filter(Boolean),
      ...lintState,
      lintScanPage: {
        entries: { returned: entryRows?.rows?.length || 0, total: entryIds.length, limit: entryIds.length, offset: 0, hasMore: false },
        sources: { returned: sourceRows?.rows?.length || 0, total: sourceRows?.rows?.length || 0, limit: 0, offset: 0, hasMore: false }
      }
    };
  }

  async function readLintState() {
    const [compactState, findings, executions, runs] = await Promise.all([
      lintStateStore.readLintCompactState(),
      query("SELECT data FROM wiki_lint_findings ORDER BY updated_at DESC, id"),
      query("SELECT data FROM wiki_lint_executions ORDER BY started_at DESC NULLS LAST, id"),
      query("SELECT data FROM wiki_lint_runs ORDER BY started_at DESC NULLS LAST, id")
    ]);
    const lintFindings = (findings?.rows || []).map((row) => row.data).filter(Boolean);
    const lintExecutions = (executions?.rows || []).map((row) => row.data).filter(Boolean);
    const lintRuns = (runs?.rows || []).map((row) => row.data).filter(Boolean);
    return {
      lintSnapshot: captureLintSnapshot({ lintFindings, lintExecutions }),
      lintConfig: compactState.lintConfig,
      lintFindings,
      lintExecutions,
      lintRuns,
      lintHealth: compactState.lintHealth
    };
  }

  async function writeLintState(lintState = {}, options = {}) {
    const next = normalizeLintState(lintState);
    const result = await withClient((client) => (
      withTransaction(client, async (tx) => {
        if (options.merge === true) await mergeLintStateWithClient(tx, next, lintStoreOptions);
        else await replaceLint(tx, next);
        return next;
      })
    ));
    if (!result) throw Object.assign(new Error("Lint snapshot persistence not confirmed"), { code: "LINT_SNAPSHOT_WRITE_UNCONFIRMED" });
    if (lintState.lintSnapshot) Object.assign(lintState.lintSnapshot, captureLintSnapshot(next));
    return result;
  }

  async function readLintStatus(options = {}) {
    const findingsLimit = normalizePositiveInt(options.findingsLimit, 50, 500);
    const findingsOffset = Math.max(0, Number(options.findingsOffset) || 0);
    const executionsLimit = normalizePositiveInt(options.executionsLimit, 20, 200);
    const runsLimit = normalizePositiveInt(options.runsLimit, 20, 100);
    const result = await query(`
      WITH lint_state AS (
        SELECT lint_config, lint_health
        FROM wiki_lint_state
        WHERE state_key = 'default'
      ), table_counts AS (
        SELECT
          (SELECT count(*) FROM wiki_lint_findings) AS findings_total,
          (SELECT count(*) FROM wiki_lint_executions) AS executions_total,
          (SELECT count(*) FROM wiki_lint_runs) AS runs_total
      ),
      finding_states AS (
        SELECT status, severity FROM wiki_lint_findings
      ),
      health_counts AS (
        SELECT jsonb_build_object(
          'open', COUNT(*) FILTER (WHERE status='open'),
          'error', COUNT(*) FILTER (WHERE status='open' AND severity='error'),
          'warn', COUNT(*) FILTER (WHERE status='open' AND severity='warn'),
          'info', COUNT(*) FILTER (WHERE status='open' AND severity='info'),
          'awaitingReview', COUNT(*) FILTER (WHERE status='awaiting_review')
        ) AS counts FROM finding_states
      ),
      finding_items AS (
        SELECT data AS item, row_number() OVER (ORDER BY updated_at DESC, id) AS ord
        FROM wiki_lint_findings
        ORDER BY updated_at DESC, id
        LIMIT $1 OFFSET $2
      ),
      execution_items AS (
        SELECT data AS item, row_number() OVER (ORDER BY started_at DESC NULLS LAST, id) AS ord
        FROM wiki_lint_executions
        ORDER BY started_at DESC NULLS LAST, id
        LIMIT $3
      ),
      run_items AS (
        SELECT data AS item, row_number() OVER (ORDER BY started_at DESC NULLS LAST, id) AS ord
        FROM wiki_lint_runs
        ORDER BY started_at DESC NULLS LAST, id
        LIMIT $4
      )
      SELECT
        (SELECT counts FROM health_counts) AS lint_health_counts,
        statement_timestamp() AS health_observed_at,
        'findings' AS health_counts_source,
        COALESCE((SELECT lint_config FROM lint_state LIMIT 1), '{}'::jsonb) AS lint_config,
        COALESCE((SELECT lint_health FROM lint_state LIMIT 1), '{}'::jsonb) AS lint_health,
        COALESCE((SELECT jsonb_agg(item ORDER BY ord) FROM finding_items), '[]'::jsonb) AS lint_findings,
        COALESCE((SELECT jsonb_agg(item ORDER BY ord) FROM execution_items), '[]'::jsonb) AS lint_executions,
        COALESCE((SELECT jsonb_agg(item ORDER BY ord) FROM run_items), '[]'::jsonb) AS lint_runs,
        (SELECT findings_total FROM table_counts) AS lint_findings_total,
        (SELECT executions_total FROM table_counts) AS lint_executions_total,
        (SELECT runs_total FROM table_counts) AS lint_runs_total
    `, [findingsLimit, findingsOffset, executionsLimit, runsLimit]);
    const row = result?.rows?.[0] || {};
    return buildLintStatusResult({
      lintConfig: row.lint_config || {},
      lintHealth: { ...(row.lint_health || {}), ...buildLintHealthCounts(row.lint_health_counts),
        observedAt: new Date(row.health_observed_at).toISOString(), countsSource: row.health_counts_source },
      lintFindings: Array.isArray(row.lint_findings) ? row.lint_findings : [],
      lintExecutions: Array.isArray(row.lint_executions) ? row.lint_executions : [],
      lintRuns: Array.isArray(row.lint_runs) ? row.lint_runs : []
    }, {
      findingsLimit,
      findingsOffset,
      findingsTotal: Number(row.lint_findings_total || 0),
      executionsLimit,
      executionsTotal: Number(row.lint_executions_total || 0),
      runsLimit,
      runsTotal: Number(row.lint_runs_total || 0)
    });
  }

  return {
    ...lintStateStore,
    readLintScanState,
    readLintState,
    writeLintState,
    readLintStatus
  };
}

async function readTargetedLintStateRecords({ lintStateStore, query }, entryIds) {
  const [compactState, findings, executions] = await Promise.all([
    lintStateStore.readLintCompactState(),
    query("SELECT data FROM wiki_lint_findings WHERE target_id = ANY($1::text[]) ORDER BY updated_at DESC, id", [entryIds]),
    query("SELECT data FROM wiki_lint_executions WHERE target_id = ANY($1::text[]) ORDER BY started_at DESC NULLS LAST, id", [entryIds])
  ]);
  const lintFindings = (findings?.rows || []).map(row => row.data).filter(Boolean);
  const lintExecutions = (executions?.rows || []).map(row => row.data).filter(Boolean);
  return {
    lintSnapshot: captureLintSnapshot({ lintFindings, lintExecutions }),
    lintConfig: compactState.lintConfig,
    lintFindings,
    lintExecutions,
    lintRuns: [],
    lintHealth: compactState.lintHealth
  };
}

function normalizeIds(value) {
  const values = Array.isArray(value) ? value : [];
  return Array.from(new Set(values.map((item) => String(item || "").trim().slice(0, 200)).filter(Boolean))).slice(0, 100);
}

async function syncLintTables(client, lintState = {}, options = {}) {
  const next = normalizeLintState(lintState);
  await writeLintSnapshotRows(client, next, options);
  await client.query("DELETE FROM wiki_lint_runs");
  for (const run of next.lintRuns) await upsertLintRunWithClient(client, run, options);
}

async function replaceLintStateWithClient(client, lintState = {}, options = {}) {
  const next = normalizeLintState(lintState);
  await deleteMissingLintRowsWithClient(client, "wiki_lint_runs", next.lintRuns);
  await writeLintSnapshotRows(client, next, options);
  for (const run of next.lintRuns) await upsertLintRunWithClient(client, run, options);
  await writeLintHealthWithClient(client, next.lintHealth);
}

async function mergeLintStateWithClient(client, lintState = {}, options = {}) {
  const next = normalizeLintState(lintState);
  await writeLintSnapshotRows(client, next, options);
  for (const run of next.lintRuns) await upsertLintRunWithClient(client, run, options);
  const [aggregate, current] = await Promise.all([
    client.query(`
      SELECT
        COUNT(*) FILTER (WHERE status = 'open')::int AS open,
        COUNT(*) FILTER (WHERE status = 'open' AND severity = 'error')::int AS error,
        COUNT(*) FILTER (WHERE status = 'open' AND severity = 'warn')::int AS warn,
        COUNT(*) FILTER (WHERE status = 'open' AND severity = 'info')::int AS info,
        COUNT(*) FILTER (WHERE status = 'awaiting_review')::int AS awaiting_review
      FROM wiki_lint_findings
    `),
    readLintCompactStateWithClient(client)
  ]);
  const counts = aggregate.rows?.[0] || {};
  const previous = current.lintHealth;
  const error = Number(counts.error || 0);
  const warn = Number(counts.warn || 0);
  const info = Number(counts.info || 0);
  await writeLintHealthWithClient(client, {
    ...next.lintHealth,
    contentFingerprint: previous.contentFingerprint || "",
    ...buildLintHealthCounts({ open: counts.open, error, warn, info, awaitingReview: counts.awaiting_review })
  });
}

async function deleteMissingLintRowsWithClient(client, table, items = []) {
  const allowedTables = new Set(["wiki_lint_findings", "wiki_lint_executions", "wiki_lint_runs"]);
  if (!allowedTables.has(table)) throw new Error(`unsupported lint table: ${table}`);
  const ids = Array.from(new Set((items || []).map((item) => String(item?.id || "").trim()).filter(Boolean)));
  if (!ids.length) {
    await client.query(`DELETE FROM ${table}${table === "wiki_lint_findings" ? " WHERE left(id,16) <> 'lint_fact_audit_'" : ""}`);
    return;
  }
  await client.query(`DELETE FROM ${table} WHERE NOT (id = ANY($1::text[]))${table === "wiki_lint_findings" ? " AND left(id,16) <> 'lint_fact_audit_'" : ""}`, [ids]);
}

async function upsertLintRunWithClient(client, run = {}, { dateOrNull } = {}) {
  if (!run?.id) return;
  await client.query(`
    INSERT INTO wiki_lint_runs (
      id, status, started_at, finished_at, data
    )
    VALUES ($1, $2, $3, $4, $5::jsonb)
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status,
      started_at = EXCLUDED.started_at,
      finished_at = EXCLUDED.finished_at,
      data = EXCLUDED.data
  `, [
    String(run.id),
    run.status || "",
    dateOrNull(run.startedAt),
    dateOrNull(run.finishedAt),
    JSON.stringify(run || {})
  ]);
}

module.exports = {
  createPostgresLintStore,
  mergeLintStateWithClient,
  syncLintTables,
  replaceLintStateWithClient
};
