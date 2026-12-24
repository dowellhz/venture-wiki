"use strict";

const { radarCandidateIdentityKey } = require("../../../radar-company/candidate-utils.js");
const {
  financingRadarCandidateNextAction,
  financingRadarCandidateUpdatedAt
} = require("./financing-radar-candidate-projection.js");

function stripFinancingRadarArrays(financingRadar = {}) {
  const radar = financingRadar && typeof financingRadar === "object" ? financingRadar : {};
  const { candidates, runs, ...meta } = radar;
  return meta;
}

async function insertRadarCandidateWithClient(client, candidate = {}, sortOrder = 0, options = {}) {
  const key = radarCandidateKey(candidate, options);
  if (!key) return;
  const result = await client.query(`
    INSERT INTO wiki_financing_radar_candidates (
      candidate_key, company_name, status, auto_ingest_status, financing_date, source_url,
      workflow_stage, workflow_outcome, blocking_code, next_action, next_action_at,
      updated_at, sort_order, data
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb)
    ON CONFLICT (candidate_key) DO NOTHING
    RETURNING data
  `, [
    key,
    candidate.companyName || "",
    candidate.status || "",
    candidate.autoIngestStatus || "",
    candidate.financingDate || "",
    candidate.sourceUrl || "",
    candidate.workflow?.stage || "discovered",
    candidate.workflow?.outcome || "pending",
    candidate.workflow?.blockingCode || "",
    financingRadarCandidateNextAction(candidate),
    options.dateOrNull(candidate.workflow?.nextActionAt),
    financingRadarCandidateUpdatedAt(candidate, options.dateOrNull),
    Number(sortOrder || 0),
    JSON.stringify(candidate || {})
  ]);
  return result?.rows?.[0]?.data || null;
}

async function upsertRadarRunWithClient(client, run = {}, sortOrder = 0, options = {}) {
  const key = radarRunKey(run, options);
  if (!key) return;
  const result = await client.query(`
    INSERT INTO wiki_financing_radar_runs (
      run_key, status, started_at, finished_at, sort_order, data
    )
    VALUES ($1, $2, $3, $4, $5, $6::jsonb)
    ${options.insertOnly && !options.advanceFailedAttempt ? "ON CONFLICT (run_key) DO NOTHING" : `ON CONFLICT (run_key) DO UPDATE SET
      status = EXCLUDED.status,
      started_at = EXCLUDED.started_at,
      finished_at = EXCLUDED.finished_at,
      sort_order = EXCLUDED.sort_order,
      data = ${options.advanceFailedAttempt ? `EXCLUDED.data || jsonb_build_object('attemptHistory',
        COALESCE(wiki_financing_radar_runs.data->'attemptHistory', '[]'::jsonb)
        || jsonb_build_array(wiki_financing_radar_runs.data - 'attemptHistory'))
      WHERE wiki_financing_radar_runs.status = 'failed'
        AND COALESCE((wiki_financing_radar_runs.data->>'executionAttempt')::integer, 0)
          < (EXCLUDED.data->>'executionAttempt')::integer` : "EXCLUDED.data"}`}
    RETURNING data
  `, [
    key,
    run.status || "",
    options.dateOrNull(run.startedAt || run.at || run.createdAt),
    options.dateOrNull(run.finishedAt || run.completedAt),
    Number(sortOrder || 0),
    JSON.stringify(run || {})
  ]);
  return result?.rows?.[0]?.data || null;
}

function radarCandidateKey(candidate = {}, { stableHash } = {}) {
  return String(candidate.storageKey || "").trim() || radarCandidateIdentityKey(candidate) || stableHash({
    companyName: candidate.companyName || "",
    financingDate: candidate.financingDate || "",
    round: candidate.round || "",
    amount: candidate.amount || "",
    sourceUrl: candidate.sourceUrl || ""
  });
}

function radarRunKey(run = {}, { stableHash } = {}) {
  return String(run.id || run.runId || "").trim() || stableHash({
    startedAt: run.startedAt || run.at || run.createdAt || "",
    finishedAt: run.finishedAt || run.completedAt || "",
    status: run.status || "",
    summary: run.summary || ""
  });
}

module.exports = {
  radarCandidateKey,
  radarRunKey,
  insertRadarCandidateWithClient,
  upsertRadarRunWithClient,
  stripFinancingRadarArrays
};
