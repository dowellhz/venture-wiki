"use strict";
const { isDeepStrictEqual } = require("node:util");
const { stringifyJsonb } = require("./us-company/postgres-us-company-json.js");
const { readUsCompanyWorkflowGroups } = require("./us-company/postgres-us-company-workflow-summary.js");
const { readUsCompanyRadarStatusMetrics } = require("./us-company/postgres-us-company-operational-projection.js");
const { assertPipelineLeaseWithQuery } = require("./knowledge-operations/postgres-pipeline-checkpoint-store.js");

const { withTransaction } = require("../../shared/unit-of-work.js");
const { normalizePositiveInt } = require("./postgres-lint-utils.js");

// Only immutable worker snapshots opt in. Object spread carries the baseline, JSON never does.
const baseline = Symbol("radarBaseline");

function createPostgresUsCompanyRadarStore({ query, withClient, dateOrNull } = {}) {
  const deps = { query, withClient, dateOrNull };
  return {
    readRecentUsCompanyRadarRuns: (limit) => readRecentUsCompanyRadarRuns(deps, limit),
    readUsCompanyRadarCandidate: (candidateId) => readUsCompanyRadarCandidate(deps, candidateId),
    readUsCompanyRadarState: (options) => readUsCompanyRadarState(deps, options),
    readUsCompanyEvidenceArchiveInput: () => readUsCompanyEvidenceArchiveInput(query),
    readUsCompanyRadarStatusState: (options) => readUsCompanyRadarStatusState(deps, options),
    readUsCompanyRadarStatusMetrics: () => readUsCompanyRadarStatusMetrics(deps),
    writeUsCompanyRadarState: (radar) => writeUsCompanyRadarState(deps, radar),
    commitUsCompanyRadarCandidate: (candidate, options) => commitUsCompanyRadarCandidate(deps, candidate, options)
  };
}

async function readUsCompanyRadarState({ query }, { configOnly, metadataOnly, includeTotals, trackChanges, candidatesOnly } = {}) {
  const configResult = await query("SELECT value FROM wiki_us_company_config WHERE key = 'radar' LIMIT 1");
  const radar = configResult?.rows?.[0]?.value || {};
  if (configOnly) return { config: radar.config || {} };
  const candidates = metadataOnly ? [] : (await query(
    "SELECT data FROM wiki_us_company_radar_candidates ORDER BY sort_order, updated_at DESC NULLS LAST, company_name, id"
  )).rows.map(row => row.data).filter(Boolean);
  const runsResult = candidatesOnly ? { rows: [] } : await query(`SELECT data FROM wiki_us_company_radar_runs
    ORDER BY sort_order, started_at DESC NULLS LAST, id${metadataOnly || trackChanges ? " LIMIT 50" : ""}`);
  const runs = runsResult.rows.map(row => row.data).filter(Boolean);
  const state = { ...radar, config: radar.config || {}, candidates, runs };
  if (metadataOnly && includeTotals) {
    state.candidateTotals = (await query(`SELECT count(*)::int AS stored,
      count(*) FILTER (WHERE data->>'enrichmentStatus' = 'succeeded')::int AS enriched
      FROM wiki_us_company_radar_candidates`)).rows[0];
  }
  if (metadataOnly || trackChanges || candidatesOnly) state[baseline] = { ...snapshot(state), candidatesOnly };
  return state;
}

function snapshot({ candidates = [], runs = [] }) {
  return {
    order: candidates.map(row => row.id),
    candidates: Object.fromEntries(candidates.map(row => [row.id, row])),
    runs: Object.fromEntries(runs.map(row => [row.id, row]))
  };
}

async function reconcileInterruptedScans(tx, run, lease) {
  if (!lease?.taskId || run.status !== "running" || run.leaseTaskId !== lease.taskId) return;
  await tx.query(`UPDATE wiki_us_company_radar_runs
    SET status = 'failed', finished_at = clock_timestamp(),
        data = data || jsonb_build_object('status', 'failed', 'finishedAt', clock_timestamp(),
          'nextStep', 'retry_discovery', 'error', 'Scan lease expired', 'replacedByRunId', $2::text)
    WHERE status = 'running' AND data->>'leaseTaskId' = $1 AND id <> $2`, [lease.taskId, run.id]);
}

async function readUsCompanyEvidenceArchiveInput(query) {
  const [configResult, candidatesResult] = await Promise.all([
    query("SELECT value->'config' AS config FROM wiki_us_company_config WHERE key = 'radar'"),
    query(`
      SELECT candidate.id, candidate.status, to_jsonb(fields) AS fields
      FROM wiki_us_company_radar_candidates candidate
      CROSS JOIN LATERAL jsonb_to_record(CASE WHEN jsonb_typeof(candidate.data)='object'
        THEN candidate.data ELSE '{}'::jsonb END) AS fields(
        "firstSeenAt" jsonb, "discoveredAt" jsonb, "evidenceRetryExhaustedAt" jsonb,
        "evidenceNextRetryAt" jsonb, "evidenceRefresh" jsonb, "enrichmentStatus" jsonb,
        "ingestStatus" jsonb, "ingestJobId" jsonb, "entityReviewStatus" jsonb, "automationBlocked" jsonb,
        "linkedEntryId" jsonb, "existingCompanyId" jsonb, "existingCompanyTitle" jsonb,
        "publishedEntryId" jsonb, "publishedUsCompanyId" jsonb, "sourceCorrection" jsonb,
        "nameEn" jsonb, "companyName" jsonb, "title" jsonb, "name" jsonb, "englishName" jsonb,
        "companyAliases" jsonb, "aliases" jsonb, "englishAliases" jsonb
      )
      WHERE candidate.status = 'evidence_pending'
        AND COALESCE(fields."evidenceRetryExhaustedAt" #>> '{}', '') <> ''
    `)
  ]);
  return {
    config: configResult.rows[0]?.config || {},
    candidates: candidatesResult.rows.map(row => ({ ...row.fields, id: row.id, status: row.status }))
  };
}

async function writeUsCompanyRadarState({ withClient, dateOrNull }, radar = {}) {
    if (radar.replaceSnapshot && radar[baseline]) throw new Error("Cannot replace from partial radar state");
    const previous = radar[baseline];
    const result = await withClient((client) => (
      withTransaction(client, async (tx) => {
        const now = new Date().toISOString();
        const meta = {
          ...radar,
          coordinationLease: undefined, candidateTotals: undefined,
          deletedCandidateIds: undefined, replaceSnapshot: undefined,
          candidates: [],
          runs: [],
          updatedAt: radar.updatedAt || now
        };
        if (!previous?.candidatesOnly) await tx.query(`
          INSERT INTO wiki_us_company_config (key, value, updated_at)
          VALUES ('radar', $1::jsonb, now())
          ON CONFLICT (key) DO UPDATE SET
            value = EXCLUDED.value,
            updated_at = now()
        `, [stringifyJsonb(meta)]);
        const candidateIds = [];
        const candidates = normalizeArray(radar.candidates);
        for (const [index, candidate] of candidates.entries()) {
          const candidateId = String(candidate.id || `candidate_${index}`);
          candidateIds.push(candidateId);
          if (previous && isDeepStrictEqual(previous.candidates[candidateId], candidate)) continue;
          await tx.query(`
            INSERT INTO wiki_us_company_radar_candidates (id, company_name, status, confidence, source_url, updated_at, sort_order, revision, data)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
            ON CONFLICT (id) DO UPDATE SET
              company_name = EXCLUDED.company_name,
              status = EXCLUDED.status,
              confidence = EXCLUDED.confidence,
              source_url = EXCLUDED.source_url,
              updated_at = EXCLUDED.updated_at,
              sort_order = EXCLUDED.sort_order,
              revision = EXCLUDED.revision,
              data = EXCLUDED.data
            WHERE EXCLUDED.revision > wiki_us_company_radar_candidates.revision
              OR (EXCLUDED.revision = wiki_us_company_radar_candidates.revision
                AND EXCLUDED.updated_at >= wiki_us_company_radar_candidates.updated_at
                AND wiki_us_company_radar_candidates.status NOT IN ('archived_evidence_expired', 'archived_china_company'))
          `, [
            candidateId,
            candidate.nameEn || candidate.companyName || "",
            candidate.status || "",
            numberOrNull(candidate.confidence),
            candidate.sourceUrl || "",
            dateOrNull(candidate.updatedAt || candidate.discoveredAt || candidate.firstSeenAt),
            index,
            candidateRevision(candidate),
            stringifyJsonb(candidate || {})
          ]);
        }
        if (previous && candidateIds.some((id, index) => id !== previous.order[index])) {
          await tx.query(`UPDATE wiki_us_company_radar_candidates c SET sort_order = positions.ordinality - 1
            FROM unnest($1::text[]) WITH ORDINALITY AS positions(id, ordinality)
            WHERE c.id = positions.id AND c.sort_order IS DISTINCT FROM positions.ordinality - 1`, [candidateIds]);
        }
        // Snapshot omission is not a deletion command: another worker may have inserted these rows.
        if (radar.deletedCandidateIds?.length) await tx.query(
          "DELETE FROM wiki_us_company_radar_candidates WHERE id = ANY($1::text[])", [radar.deletedCandidateIds]);
        if (radar.replaceSnapshot === true) await deleteMissingRows(tx, "wiki_us_company_radar_candidates", candidateIds);
        const runIds = [];
        const runs = previous?.candidatesOnly ? [] : normalizeArray(radar.runs);
        for (const [index, run] of runs.entries()) {
          const runId = String(run.id || run.runId || `run_${index}`);
          runIds.push(runId);
          if (previous && isDeepStrictEqual(previous.runs[runId], run)) continue;
          if (index === 0) await reconcileInterruptedScans(tx, run, radar.coordinationLease);
          await tx.query(`
            INSERT INTO wiki_us_company_radar_runs (id, status, started_at, finished_at, sort_order, data)
            VALUES ($1, $2, $3, $4, $5, $6::jsonb)
            ON CONFLICT (id) DO UPDATE SET
              status = EXCLUDED.status,
              started_at = EXCLUDED.started_at,
              finished_at = EXCLUDED.finished_at,
              sort_order = EXCLUDED.sort_order,
              data = EXCLUDED.data
            WHERE (wiki_us_company_radar_runs.status NOT IN ('completed', 'succeeded')
              AND NOT (wiki_us_company_radar_runs.status = 'failed' AND EXCLUDED.status = 'running'))
              OR EXCLUDED.status = wiki_us_company_radar_runs.status
          `, [
            runId,
            run.status || "",
            dateOrNull(run.startedAt),
            dateOrNull(run.finishedAt),
            index,
            stringifyJsonb(run || {})
          ]);
        }
        if (radar.replaceSnapshot === true) await deleteMissingRows(tx, "wiki_us_company_radar_runs", runIds);
        // Hold the heartbeat row only for the final fence and COMMIT.
        await assertPipelineLeaseWithQuery(tx.query.bind(tx), radar.coordinationLease);
        return { ok: true, candidates: candidates.length, runs: runs.length };
      })
    ));
    if (previous) Object.assign(previous, snapshot(radar));
    return result;
}

async function readUsCompanyRadarCandidate({ query }, candidateId) {
  const id = String(candidateId || "").trim();
  if (!id) return null;
  const result = await query(
    "SELECT data, revision FROM wiki_us_company_radar_candidates WHERE id = $1 LIMIT 1",
    [id]
  );
  const row = result?.rows?.[0];
  return row?.data ? { ...row.data, workflowRevision: Number(row.revision || 0) } : null;
}

async function commitUsCompanyRadarCandidate({ withClient, dateOrNull }, candidate = {}, options = {}) {
  const id = String(candidate.id || "").trim();
  if (!id) return { ok: false, error: "候选 id 不能为空" };
  return withClient((client) => withTransaction(client, async (tx) => {
    const locked = await tx.query(
      `SELECT revision, ($2::jsonb IS NULL OR (data - 'workflowRevision') = ($2::jsonb - 'workflowRevision')) AS same_snapshot
      FROM wiki_us_company_radar_candidates WHERE id = $1 LIMIT 1 FOR UPDATE`,
      [id, options.expectedCandidate ? stringifyJsonb(options.expectedCandidate) : null]
    );
    const row = locked?.rows?.[0];
    if (!row) {
      if (!options.allowCreate) return { ok: false, error: "未找到候选" };
      return insertUsCompanyRadarCandidate(tx, dateOrNull, candidate, options);
    }
    const actualRevision = Number(row.revision || 0);
    const expectedRevision = Number(options.expectedRevision);
    if ((Number.isInteger(expectedRevision) && expectedRevision !== actualRevision)
      || (options.expectedCandidate && row.same_snapshot !== true)) {
      return candidateRevisionConflict(id, expectedRevision, actualRevision);
    }
    const revision = actualRevision + 1;
    const next = { ...candidate, workflowRevision: revision };
    await tx.query(`
      UPDATE wiki_us_company_radar_candidates
      SET company_name = $2, status = $3, confidence = $4, source_url = $5,
          updated_at = $6, revision = $7, data = $8::jsonb
      WHERE id = $1
    `, [
      id,
      next.nameEn || next.companyName || "",
      next.status || "",
      numberOrNull(next.confidence),
      next.sourceUrl || "",
      dateOrNull(next.updatedAt),
      revision,
      stringifyJsonb(next)
    ]);
    return { ok: true, candidate: next, previousRevision: actualRevision, revision };
  }));
}

async function insertUsCompanyRadarCandidate(tx, dateOrNull, candidate, options) {
  const expectedRevision = Number(options.expectedRevision);
  if (Number.isInteger(expectedRevision) && expectedRevision !== 0) {
    return candidateRevisionConflict(candidate.id, expectedRevision, 0);
  }
  const revision = 1;
  const next = { ...candidate, workflowRevision: revision };
  const inserted = await tx.query(`
    INSERT INTO wiki_us_company_radar_candidates
      (id, company_name, status, confidence, source_url, updated_at, sort_order, revision, data)
    VALUES ($1, $2, $3, $4, $5, $6, 0, $7, $8::jsonb)
    ON CONFLICT (id) DO NOTHING
    RETURNING id
  `, [
    candidate.id,
    next.nameEn || next.companyName || "",
    next.status || "",
    numberOrNull(next.confidence),
    next.sourceUrl || "",
    dateOrNull(next.updatedAt),
    revision,
    stringifyJsonb(next)
  ]);
  if (!inserted?.rows?.length) {
    return candidateRevisionConflict(candidate.id, expectedRevision, 1);
  }
  return { ok: true, candidate: next, previousRevision: 0, revision };
}

function candidateRevisionConflict(candidateId, expectedRevision, actualRevision) {
  return {
    ok: false,
    error: "US candidate revision conflict",
    code: "US_CANDIDATE_REVISION_CONFLICT",
    candidateId,
    expectedRevision,
    actualRevision,
    staleWriteRejected: true
  };
}

async function readUsCompanyRadarStatusState(deps, options = {}) {
    const { query } = deps;
    const candidateLimit = normalizePositiveInt(options.candidateLimit ?? options.limit, 80, 300);
    if (options.activityOnly) {
      const result = await query(`
        SELECT id, company_name AS "companyName", updated_at AS "updatedAt",
               data->>'ingestStatus' AS "ingestStatus", data->>'ingestJobId' AS "ingestJobId"
        FROM wiki_us_company_radar_candidates
        WHERE data->>'ingestStatus' IN ('queued', 'running')
        ORDER BY sort_order, updated_at DESC NULLS LAST, id
        LIMIT $1
      `, [candidateLimit]);
      return { usCompanyRadar: { candidates: result.rows } };
    }
    const runLimit = normalizePositiveInt(options.runLimit, 20, 100);
    const [configResult, candidatesResult, runsResult, latestRunResult, metrics, workflowGroups] = await Promise.all([
      query("SELECT value FROM wiki_us_company_config WHERE key = 'radar' LIMIT 1"),
      query(`
        SELECT data
        FROM wiki_us_company_radar_candidates
        ORDER BY sort_order, updated_at DESC NULLS LAST, company_name, id
        LIMIT $1
      `, [candidateLimit]),
      query(`
        SELECT data
        FROM wiki_us_company_radar_runs
        ORDER BY sort_order, started_at DESC NULLS LAST, id
        LIMIT $1
      `, [runLimit]),
      query(`
        SELECT data
        FROM wiki_us_company_radar_runs
        ORDER BY sort_order, started_at DESC NULLS LAST, id
        LIMIT 1
      `),
      readUsCompanyRadarStatusMetrics(deps), readUsCompanyWorkflowGroups(query)
    ]);
    const radar = configResult?.rows?.[0]?.value || {};
    return {
      usCompanyRadarStatusPrecomputed: true,
      usCompanyRadar: {
        ...radar,
        config: radar.config || {},
        candidates: (candidatesResult?.rows || []).map((row) => row.data).filter(Boolean),
        runs: (runsResult?.rows || []).map((row) => row.data).filter(Boolean)
      },
      latestRun: latestRunResult?.rows?.[0]?.data || null,
      usCompanyRadarMetrics: metrics,
      workflowGroups,
      usCompanyRadarPage: {
        candidates: { total: metrics.totalCandidates },
        runs: { total: metrics.totalRuns }
      }
    };
}

async function readRecentUsCompanyRadarRuns({ query }, limit = 20) {
    const runLimit = normalizePositiveInt(limit, 20, 100);
    const result = await query(`
      SELECT data
      FROM wiki_us_company_radar_runs
      ORDER BY sort_order, started_at DESC NULLS LAST, id
      LIMIT $1
    `, [runLimit]);
    return {
      runs: (result?.rows || []).map((row) => row.data).filter(Boolean)
    };
}

async function deleteMissingRows(client, tableName = "", ids = []) {
  const safeTable = tableName === "wiki_us_company_radar_candidates"
    ? "wiki_us_company_radar_candidates"
    : tableName === "wiki_us_company_radar_runs"
      ? "wiki_us_company_radar_runs"
      : "";
  if (!safeTable) throw new Error("invalid US radar table");
  if (!ids.length) {
    await client.query(`DELETE FROM ${safeTable}`);
    return;
  }
  await client.query(`DELETE FROM ${safeTable} WHERE NOT (id = ANY($1::text[]))`, [ids]);
}

function normalizeArray(value) {
  return Array.isArray(value) ? value : [];
}

function numberOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function candidateRevision(candidate = {}) {
  const value = Number(candidate.workflowRevision || 0);
  return Number.isInteger(value) && value >= 0 ? value : 0;
}


module.exports = {
  createPostgresUsCompanyRadarStore
};
