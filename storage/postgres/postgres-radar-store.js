"use strict";
const { publicationMetricsSql } = require("./radar/publication-metrics.js");
const { createPostgresManualEvidenceSourceRetryStore } = require("./radar/postgres-manual-evidence-source-retry-store.js");
const { createPostgresManualEvidenceStageRecoveryStore } = require("./radar/postgres-manual-evidence-stage-recovery-store.js");
const { createPostgresManualEvidenceRetentionStore } = require("./radar/postgres-manual-evidence-retention-store.js");
const { createPostgresManualEvidenceReviewStore } = require("./radar/postgres-manual-evidence-review-store.js");
const { createPostgresTaskArtifactRetentionStore } = require("./task-artifacts/postgres-task-artifact-retention-store.js");
const { createPostgresTaskArtifactObservationStore } = require("./task-artifacts/postgres-task-artifact-observation-store.js");
const { createPostgresRadarRecoveryAdminStore } = require("./radar/postgres-radar-recovery-admin-store.js");
const { createPostgresRadarJobRecoveryStore } = require("./radar/postgres-radar-job-recovery-store.js");
const { createPostgresRadarModelBudgetStore } = require("./radar/postgres-radar-model-budget-store.js");
const { createPostgresRadarLateArtifactStore } = require("./radar/postgres-radar-late-artifact-store.js");
const { createPostgresRadarBudgetObservationStore } = require("./radar/postgres-radar-budget-observation-store.js");
const { createPostgresRadarBudgetRetentionStore } = require("./radar/postgres-radar-budget-retention-store.js");
const {
  createPostgresRadarExecutionReceiptRetentionStore
} = require("./radar/postgres-radar-execution-receipt-retention-store.js");
const { createPostgresRadarMutationStore } = require("./radar/postgres-radar-mutation-store.js");
const { createPostgresRadarScanStore } = require("./radar/postgres-radar-scan-store.js");
const { createPostgresRadarLegacyMigrationStore } = require("./radar/postgres-radar-legacy-migration-store.js");
const { createPostgresFinancingRadarMetaStore } = require("./radar/postgres-financing-radar-meta-store.js");

const { normalizePositiveInt } = require("./postgres-lint-utils.js");
const { stableHash: defaultStableHash } = require("./postgres-wiki-utils.js");
const {
  radarCandidateKey
} = require("./radar/postgres-financing-radar-state-projection.js");
const {
  createPostgresFinancingRadarWorkRepository
} = require("./radar/postgres-financing-radar-work-repository.js");
const {
  financingRadarCandidateWorkGuard
} = require("./radar/financing-radar-candidate-projection.js");
const {
  existingCompanyNamesCteSql,
  visibleCompanyCandidateSql
} = require("./radar/postgres-financing-radar-visibility-query.js");

function createPostgresRadarStore({
  artifactLimits,
  query,
  withClient,
  getPool,
  ensureSchema,
  stableHash = defaultStableHash,
  dateOrNull = defaultDateOrNull
} = {}) {
  const radarStoreOptions = { stableHash, dateOrNull };
  const metaStore = createPostgresFinancingRadarMetaStore({ query });
  const legacyStore = createPostgresRadarLegacyMigrationStore({ query, withClient, options: radarStoreOptions });
  const workRepository = createPostgresFinancingRadarWorkRepository({
    withClient,
    ensureSchema,
    candidateKey: (candidate) => radarCandidateKey(candidate, radarStoreOptions),
    dateOrNull
  });
  const recoveryStore = createPostgresRadarJobRecoveryStore({ query, withClient });
  const readFinancingRadarStatusMetrics = () => queryFinancingRadarStatusMetrics(query);

  async function readFinancingRadarState() {
    const [legacy, meta, candidateRows, runRows] = await Promise.all([
      legacyStore.inspectFinancingRadarLegacyState(),
      metaStore.readMeta(),
      query("SELECT data || jsonb_build_object('storageKey', candidate_key) AS data FROM wiki_financing_radar_candidates ORDER BY sort_order, updated_at DESC NULLS LAST, candidate_key"),
      query("SELECT data FROM wiki_financing_radar_runs ORDER BY sort_order, started_at DESC NULLS LAST, run_key")
    ]);
    const candidates = (candidateRows?.rows || []).map((row) => row.data).filter(Boolean);
    const runs = (runRows?.rows || []).map((row) => row.data).filter(Boolean);
    assertNoImplicitLegacyImport(legacy, candidates.length, runs.length);
    return buildFinancingRadarAppState({
      financingRadar: meta,
      financingRadarCandidates: candidates,
      financingRadarRuns: runs
    });
  }

  async function patchFinancingRadarCandidate(candidate = {}, patch = {}, execute = query, removedFields = []) {
    const key = radarCandidateKey(candidate, { stableHash });
    if (!key || !patch || typeof patch !== "object" || !Object.keys(patch).length) return null;
    const patchJson = JSON.stringify(patch);
    const updatedAt = dateOrNull(
      patch.updatedAt
        || patch.autoIngestAt
        || patch.workflow?.updatedAt
        || new Date().toISOString()
    );
    const nextActionAt = dateOrNull(patch.workflow?.nextActionAt);
    const workGuard = financingRadarCandidateWorkGuard(candidate);
    const result = await execute(`
      UPDATE wiki_financing_radar_candidates
      SET
        company_name = CASE WHEN $2::jsonb ? 'companyName' THEN COALESCE($2::jsonb->>'companyName', '') ELSE company_name END,
        status = CASE WHEN $2::jsonb ? 'status' THEN COALESCE($2::jsonb->>'status', '') ELSE status END,
        auto_ingest_status = CASE WHEN $2::jsonb ? 'autoIngestStatus' THEN COALESCE($2::jsonb->>'autoIngestStatus', '') ELSE auto_ingest_status END,
        financing_date = CASE WHEN $2::jsonb ? 'financingDate' THEN COALESCE($2::jsonb->>'financingDate', '') ELSE financing_date END,
        source_url = CASE WHEN $2::jsonb ? 'sourceUrl' THEN COALESCE($2::jsonb->>'sourceUrl', '') ELSE source_url END,
        workflow_stage = COALESCE(NULLIF($2::jsonb #>> '{workflow,stage}', ''), workflow_stage),
        workflow_outcome = COALESCE(NULLIF($2::jsonb #>> '{workflow,outcome}', ''), workflow_outcome),
        blocking_code = CASE WHEN $2::jsonb #> '{workflow,blockingCode}' IS NOT NULL
          THEN COALESCE($2::jsonb #>> '{workflow,blockingCode}', '') ELSE blocking_code END,
        next_action = CASE WHEN $2::jsonb #> '{workflow,nextAction}' IS NOT NULL
          THEN COALESCE($2::jsonb #>> '{workflow,nextAction}', '') ELSE next_action END,
        next_action_at = CASE WHEN $2::jsonb #> '{workflow,nextActionAt}' IS NOT NULL
          THEN $4::timestamptz ELSE next_action_at END,
        updated_at = GREATEST(updated_at, $3::timestamptz),
        data = (data || $2::jsonb) - $9::text[] || jsonb_build_object('storageKey', candidate_key)
      WHERE candidate_key = $1
        AND (
          (lease_id = $5 AND version = $6::bigint AND lease_expires_at > now())
          OR (
            (lease_id = '' OR lease_expires_at IS NULL OR lease_expires_at <= now())
            AND (data - 'storageKey') = ($7::jsonb - 'storageKey')
          )
        )
        AND COALESCE(data->>'autoIngestJobId', '') = $8
        AND (NOT (data ? 'autoIngestHistoricalGrant') OR (
          NOT ('autoIngestHistoricalGrant' = ANY($9::text[]))
          AND NOT ('autoIngestAttempts' = ANY($9::text[]))
          AND (NOT ($2::jsonb ? 'autoIngestAttempts') OR CASE
            WHEN data->>'autoIngestAttempts' ~ '^[0-9]+$' AND $2::jsonb->>'autoIngestAttempts' ~ '^[0-9]+$'
            THEN ($2::jsonb->>'autoIngestAttempts')::numeric >= (data->>'autoIngestAttempts')::numeric
            ELSE false END)
          AND (
            NOT ($2::jsonb ? 'autoIngestHistoricalGrant')
            OR $2::jsonb->'autoIngestHistoricalGrant' = data->'autoIngestHistoricalGrant'
          )
        ))
        AND (
          COALESCE(data->>'autoIngestTaskId', '') = ''
          OR (NOT ('autoIngestTaskId' = ANY($9::text[])) AND (
            NOT ($2::jsonb ? 'autoIngestTaskId')
            OR $2::jsonb->>'autoIngestTaskId' = data->>'autoIngestTaskId'
          ))
        )
        AND (
          (lease_id = $5 AND version = $6::bigint AND lease_expires_at > now())
          OR (
            NOT (workflow_outcome = 'published' OR auto_ingest_status = 'succeeded'
              OR COALESCE(data->>'autoIngestEntryId', '') <> '')
            OR (
              (NOT ($2::jsonb ? 'workflow') OR (
                $2::jsonb #>> '{workflow,outcome}' = 'published' AND $2::jsonb #>> '{workflow,stage}' = 'published'
              ))
              AND (NOT ($2::jsonb ? 'autoIngestStatus')
                OR COALESCE($2::jsonb->>'autoIngestStatus', '') IN ('succeeded', auto_ingest_status))
              AND (NOT ($2::jsonb ? 'entryId') OR $2::jsonb->>'entryId' = data->>'entryId')
              AND (NOT ($2::jsonb ? 'autoIngestEntryId') OR $2::jsonb->>'autoIngestEntryId' = data->>'autoIngestEntryId')
              AND (NOT ($2::jsonb ? 'autoIngestJobId') OR COALESCE($2::jsonb->>'autoIngestJobId', '') = $8)
            )
          )
        )
      RETURNING data || jsonb_build_object('storageKey', candidate_key) AS data
    `, [key, patchJson, updatedAt, nextActionAt, workGuard.leaseId, workGuard.version,
      JSON.stringify(candidate), String(candidate.autoIngestJobId || ""), removedFields]);
    return result?.rows?.[0]?.data || null;
  }

  async function readFinancingRadarStatusState(options = {}) {
    const candidateLimit = normalizePositiveInt(options.candidateLimit ?? options.limit, 80, 500);
    const runLimit = normalizePositiveInt(options.runLimit, 20, 100);
    const pool = await getPool();
    if (!pool) throw Object.assign(new Error("Postgres 雷达状态存储不可用"), { code: "RADAR_STORAGE_UNAVAILABLE" });
    await ensureSchema();
    const [legacy, meta, candidateCount, runCount] = await Promise.all([
      legacyStore.inspectFinancingRadarLegacyState(),
      metaStore.readMeta(),
      query("SELECT COUNT(*)::int AS total FROM wiki_financing_radar_candidates"),
      query("SELECT COUNT(*)::int AS total FROM wiki_financing_radar_runs")
    ]);
    assertNoImplicitLegacyImport(
      legacy,
      Number(candidateCount?.rows?.[0]?.total || 0),
      Number(runCount?.rows?.[0]?.total || 0)
    );
    const [candidates, visibleCandidateCount, runs, latestRun, metrics] = await Promise.all([
      query(`
        ${existingCompanyNamesCteSql()}
        SELECT data || jsonb_build_object('storageKey', candidate_key, 'workflowWork',
          COALESCE(data->'workflowWork', '{}'::jsonb) || jsonb_build_object(
            'checkpoint', work_checkpoint, 'leaseId', lease_id, 'leaseExpiresAt', lease_expires_at, 'version', version)) AS data
        FROM wiki_financing_radar_candidates candidate
        WHERE ${visibleCompanyCandidateSql()}
        ORDER BY sort_order, updated_at DESC NULLS LAST, candidate_key
        LIMIT $1
      `, [candidateLimit]),
      query(`
        ${existingCompanyNamesCteSql()}
        SELECT COUNT(*)::int AS total
        FROM wiki_financing_radar_candidates candidate
        WHERE ${visibleCompanyCandidateSql()}
      `),
      query(`
        SELECT data
        FROM wiki_financing_radar_runs
        ORDER BY sort_order, started_at DESC NULLS LAST, run_key
        LIMIT $1
      `, [runLimit]),
      query(`
        SELECT data
        FROM wiki_financing_radar_runs
        ORDER BY sort_order, started_at DESC NULLS LAST, run_key
        LIMIT 1
      `),
      readFinancingRadarStatusMetrics()
    ]);
    return {
      financingRadarStatusPrecomputed: true,
      financingRadar: {
        ...meta,
        candidates: (candidates?.rows || []).map((row) => row.data).filter(Boolean),
        runs: (runs?.rows || []).map((row) => row.data).filter(Boolean)
      },
      entries: [],
      latestRun: latestRun?.rows?.[0]?.data || null,
      financingRadarMetrics: metrics,
      financingRadarPage: {
        candidates: { total: Number(visibleCandidateCount?.rows?.[0]?.total || 0) },
        runs: { total: Number(runCount?.rows?.[0]?.total || 0) }
      }
    };
  }

  return {
    ...createPostgresManualEvidenceSourceRetryStore({ withClient }),
    ...createPostgresManualEvidenceStageRecoveryStore({ withClient }),
    ...createPostgresManualEvidenceRetentionStore({ withClient }),
    ...createPostgresManualEvidenceReviewStore({ query, withClient }),
    ...legacyStore,
    ...createPostgresRadarMutationStore({
      withClient, metaStore, options: radarStoreOptions,
      patchCandidate: (client, candidate, patch, removedFields) => patchFinancingRadarCandidate(candidate, patch, client.query.bind(client), removedFields)
    }),
    ...createPostgresRadarScanStore({
      withClient, metaStore, options: radarStoreOptions,
      patchCandidate: (client, candidate, patch) => patchFinancingRadarCandidate(candidate, patch, client.query.bind(client))
    }),
    listExpiredDraftRadarCandidates: workRepository.listExpiredDraftRadarCandidates,
    patchFinancingRadarCandidate,
    claimFinancingRadarCandidateWork: workRepository.claimCandidateWork,
    checkFinancingRadarCandidateWork: workRepository.checkCandidateWork,
    listManualEvidenceRecoveryCandidates: workRepository.listManualEvidenceRecoveryCandidates,
    readRadarDraftApprovalBinding: workRepository.readDraftApprovalBinding,
    checkpointFinancingRadarCandidateWork: workRepository.checkpointCandidateWork,
    releaseFinancingRadarCandidateWork: workRepository.releaseCandidateWork,
    readFinancingRadarMeta: metaStore.readMeta,
    readFinancingRadarState,
    readFinancingRadarStatusState,
    readFinancingRadarStatusMetrics,
    ...recoveryStore,
    ...createPostgresRadarModelBudgetStore({ withClient, artifactLimits }),
    ...createPostgresRadarLateArtifactStore({ query, withClient, artifactLimits }),
    ...createPostgresRadarBudgetRetentionStore({ withClient, stableHash }),
    ...createPostgresRadarExecutionReceiptRetentionStore({ withClient }),
    ...createPostgresTaskArtifactRetentionStore({ withClient }),
    ...createPostgresRadarBudgetObservationStore({ query }),
    ...createPostgresTaskArtifactObservationStore({ query }),
    ...createPostgresRadarRecoveryAdminStore({ query })
  };
}

async function queryFinancingRadarStatusMetrics(query) {
  const result = await query(`
    WITH reporting_window AS (
      SELECT to_char((statement_timestamp() - interval '7 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS cutoff,
             to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS latest
    ), filtered AS MATERIALIZED (
      SELECT
        candidate.status,
        candidate.workflow_stage,
        candidate.workflow_outcome,
        COALESCE(NULLIF(candidate.auto_ingest_status, ''), candidate.data->>'autoIngestStatus', '') AS auto_ingest_status,
        candidate.data #>> '{workflow,outcome}' AS json_workflow_outcome,
        candidate.data #>> '{workflow,stage}' AS json_workflow_stage,
        candidate.data #>> '{semanticNormalization,status}' AS semantic_status,
        candidate.data->>'feishuNotifiedAt' AS feishu_notified_at,
        candidate.updated_at,
        candidate.next_action, candidate.next_action_at,
        candidate.data->>'discoveredAt' AS discovered_at,
        COALESCE(NULLIF(candidate.data->>'autoIngestAt', ''), candidate.data #>> '{workflow,updatedAt}') AS published_at,
        candidate.data->>'archivedAt' AS archived_at,
        NULLIF(btrim(candidate.data->>'autoIngestDraftId'), '') IS NOT NULL AS has_draft_reference,
        EXISTS (SELECT 1 FROM wiki_drafts draft
          WHERE draft.id=NULLIF(btrim(candidate.data->>'autoIngestDraftId'), '')) AS has_draft_record,
        (NULLIF(btrim(candidate.data->>'entryId'), '') IS NOT NULL
          OR NULLIF(btrim(candidate.data->>'autoIngestEntryId'), '') IS NOT NULL) AS has_entry_reference,
        EXISTS (SELECT 1 FROM wiki_entries entry
          WHERE entry.id IN (btrim(candidate.data->>'entryId'), btrim(candidate.data->>'autoIngestEntryId'))
            AND entry.entry_type='公司' AND entry.status='已发布') AS has_published_company
      FROM wiki_financing_radar_candidates candidate
    )
    SELECT
      ${publicationMetricsSql("cn")} AS publications,
      statement_timestamp() AS observed_at,
      COUNT(*) FILTER (WHERE has_draft_record)::int AS candidates_with_draft_record,
      COUNT(*) FILTER (WHERE has_draft_reference AND NOT has_draft_record)::int AS missing_draft_references,
      COUNT(*) FILTER (WHERE has_published_company)::int AS candidates_with_published_company,
      COUNT(*) FILTER (WHERE has_entry_reference AND NOT has_published_company)::int AS unverified_company_references,
      COUNT(*) FILTER (WHERE COALESCE(json_workflow_outcome, workflow_outcome, '')='published'
        AND NOT has_published_company)::int AS published_without_linked_company,
      COUNT(*) FILTER (WHERE has_draft_record
        AND (COALESCE(json_workflow_outcome, workflow_outcome, '')='failed'
          OR auto_ingest_status='failed'))::int AS failed_with_draft_record,
      COUNT(*)::int AS total_candidates,
      COUNT(*) FILTER (WHERE COALESCE(json_workflow_outcome, workflow_outcome, 'pending') NOT IN ('published', 'archived', 'failed'))::int AS active_candidates,
      COUNT(*) FILTER (WHERE COALESCE(json_workflow_outcome, workflow_outcome, 'pending') IN ('published', 'archived', 'failed'))::int AS historical_candidates,
      COUNT(*) FILTER (
        WHERE COALESCE(semantic_status, '') IN ('pending', 'warning')
          AND COALESCE(json_workflow_outcome, workflow_outcome, 'pending') NOT IN ('published', 'archived', 'failed')
      )::int AS semantic_pending,
      COUNT(*) FILTER (
        WHERE COALESCE(json_workflow_stage, workflow_stage, '') = 'evidence_pending'
          AND COALESCE(json_workflow_outcome, workflow_outcome, 'pending') NOT IN ('published', 'archived', 'failed')
      )::int AS evidence_pending,
      COUNT(*) FILTER (
        WHERE COALESCE(json_workflow_stage, workflow_stage, '') = 'draft_recoverable'
          AND COALESCE(json_workflow_outcome, workflow_outcome, 'pending') NOT IN ('published', 'archived', 'failed')
      )::int AS draft_recoverable,
      COUNT(*) FILTER (
        WHERE COALESCE(json_workflow_stage, workflow_stage, '') = 'manual_review'
          AND COALESCE(json_workflow_outcome, workflow_outcome, 'pending') NOT IN ('published', 'archived', 'failed')
      )::int AS manual_review,
      COUNT(*) FILTER (WHERE COALESCE(json_workflow_outcome, workflow_outcome, '') = 'published')::int AS published,
      COUNT(*) FILTER (WHERE COALESCE(json_workflow_outcome, workflow_outcome, '') = 'archived')::int AS archived,
      COUNT(*) FILTER (WHERE status LIKE '%新公司%')::int AS new_companies,
      COUNT(*) FILTER (WHERE status LIKE '%已存在%')::int AS existing_companies,
      COUNT(*) FILTER (WHERE auto_ingest_status = 'succeeded')::int AS auto_ingest_succeeded,
      COUNT(*) FILTER (WHERE auto_ingest_status = 'running')::int AS auto_ingest_running,
      COUNT(*) FILTER (WHERE auto_ingest_status = 'retrying')::int AS auto_ingest_retrying,
      COUNT(*) FILTER (
        WHERE (COALESCE(json_workflow_outcome, workflow_outcome, '') = 'failed' OR auto_ingest_status = 'failed')
          AND COALESCE(json_workflow_outcome, workflow_outcome, '') NOT IN ('published', 'archived', 'blocked')
          AND status <> '已归档'
      )::int AS unresolved_terminal_failures,
      COUNT(*) FILTER (
        WHERE auto_ingest_status = 'failed'
          AND COALESCE(json_workflow_outcome, '') <> 'blocked'
      )::int AS auto_ingest_failed,
      COUNT(*) FILTER (
        WHERE auto_ingest_status = 'failed'
          AND COALESCE(json_workflow_outcome, '') <> 'blocked'
          AND updated_at >= now() - interval '24 hours'
      )::int AS recent_auto_ingest_failed,
      COUNT(*) FILTER (WHERE COALESCE(json_workflow_outcome, '') = 'blocked')::int AS auto_ingest_blocked,
      COUNT(*) FILTER (WHERE COALESCE(feishu_notified_at, '') <> '')::int AS feishu_notified,
      COUNT(*) FILTER (WHERE discovered_at BETWEEN cutoff AND latest)::int AS discovered_7d,
      COUNT(*) FILTER (WHERE has_published_company AND COALESCE(json_workflow_outcome, workflow_outcome) = 'published'
        AND published_at BETWEEN cutoff AND latest)::int AS published_7d,
      COUNT(*) FILTER (WHERE COALESCE(json_workflow_outcome, workflow_outcome) = 'archived'
        AND archived_at BETWEEN cutoff AND latest)::int AS archived_7d,
      COUNT(*) FILTER (WHERE COALESCE(json_workflow_outcome, workflow_outcome) IN ('pending', 'blocked')
        AND next_action IN ('enqueue_ingest', 'retry_ingest') AND COALESCE(next_action_at <= statement_timestamp(), true))::int AS due_ingest,
      COUNT(*) FILTER (WHERE next_action = 'await_new_evidence'
        AND COALESCE(json_workflow_outcome, workflow_outcome) IN ('blocked', 'pending'))::int AS waiting_evidence,
      MIN(NULLIF(discovered_at, '')) FILTER (WHERE next_action = 'await_new_evidence'
        AND COALESCE(json_workflow_outcome, workflow_outcome) IN ('blocked', 'pending')) AS oldest_waiting_evidence_at
    FROM filtered CROSS JOIN reporting_window
  `);
  return financingRadarMetricsFromRow(result?.rows?.[0] || {});
}

function financingRadarMetricsFromRow(row = {}) {
  return {
    ...(row.publications ? { publications: row.publications } : {}),
    throughput: {
      discovered7d: Number(row.discovered_7d || 0),
      published7d: Number(row.published_7d || 0),
      archived7d: Number(row.archived_7d || 0),
      ready: Number(row.due_ingest || 0),
      waitingEvidence: Number(row.waiting_evidence || 0),
      oldestWaitingEvidenceAt: row.oldest_waiting_evidence_at || null
    },
    artifacts: {
      scope: "current-candidate-links", observedAt: row.observed_at || null,
      candidatesWithDraftRecord: Number(row.candidates_with_draft_record || 0),
      missingDraftReferences: Number(row.missing_draft_references || 0),
      candidatesWithPublishedCompany: Number(row.candidates_with_published_company || 0),
      unverifiedCompanyReferences: Number(row.unverified_company_references || 0),
      publishedWithoutLinkedCompany: Number(row.published_without_linked_company || 0),
      failedWithDraftRecord: Number(row.failed_with_draft_record || 0)
    },
    totalCandidates: Number(row.total_candidates || 0),
    activeCandidates: Number(row.active_candidates || 0),
    historicalCandidates: Number(row.historical_candidates || 0),
    semanticPending: Number(row.semantic_pending || 0),
    evidencePending: Number(row.evidence_pending || 0),
    draftRecoverable: Number(row.draft_recoverable || 0),
    manualReview: Number(row.manual_review || 0),
    published: Number(row.published || 0),
    archived: Number(row.archived || 0),
    newCompanies: Number(row.new_companies || 0),
    existingCompanies: Number(row.existing_companies || 0),
    autoIngestSucceeded: Number(row.auto_ingest_succeeded || 0),
    autoIngestRunning: Number(row.auto_ingest_running || 0),
    autoIngestRetrying: Number(row.auto_ingest_retrying || 0),
    autoIngestFailed: Number(row.auto_ingest_failed || 0),
    unresolvedTerminalFailures: Number(row.unresolved_terminal_failures || 0),
    recentAutoIngestFailed: Number(row.recent_auto_ingest_failed || 0),
    autoIngestBlocked: Number(row.auto_ingest_blocked || 0),
    feishuNotified: Number(row.feishu_notified || 0)
  };
}

function buildFinancingRadarAppState(app = {}) {
  const legacy = app.financingRadar && typeof app.financingRadar === "object" ? app.financingRadar : {};
  const candidates = Array.isArray(app.financingRadarCandidates)
    ? app.financingRadarCandidates
    : (Array.isArray(legacy.candidates) ? legacy.candidates : []);
  const runs = Array.isArray(app.financingRadarRuns)
    ? app.financingRadarRuns
    : (Array.isArray(legacy.runs) ? legacy.runs : []);
  return {
    ...legacy,
    candidates,
    runs
  };
}

function assertNoImplicitLegacyImport(legacy, candidateCount, runCount) {
  if (legacy?.migrationStatus === "completed") return;
  if (candidateCount || runCount) return;
  if (!legacy?.candidates && !legacy?.runs) return;
  throw Object.assign(new Error("雷达专用表为空，但存在历史快照；需要显式对账迁移，禁止自动恢复旧候选"), {
    code: "RADAR_LEGACY_MIGRATION_REQUIRED", legacyCandidates: legacy.candidates, legacyRuns: legacy.runs
  });
}

function defaultDateOrNull(value) {
  const date = value instanceof Date ? value : new Date(value || "");
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

module.exports = {
  createPostgresRadarStore,
  buildFinancingRadarAppState
};
