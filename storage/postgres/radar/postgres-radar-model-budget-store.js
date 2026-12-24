"use strict";

const { createPostgresTaskArtifactRepository } = require("../task-artifacts/postgres-task-artifact-repository.js");
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { lockJobExecutionWithClient } = require("../jobs/postgres-job-execution-guard.js");
const { lockRadarCandidateExecution } = require("./postgres-radar-candidate-execution-guard.js");
const { lockRadarPublishedEntryBudgetOwner, readRadarPublishedEntryBudgetOwner, lockPublishedEntryExecution } = require("./postgres-radar-published-entry-budget-guard.js");
const { checkRemediationExecutionChain } = require("../quality/postgres-remediation-execution-guard.js");
const { classifyPostgresFailure } = require("../postgres-pool-observability.js");
const { RETIRED_MODEL_BUDGET_KIND } = require("../../../ai/model-budget-retirement.js");

const { radarScanTaskId } = require("../../../shared/radar-scan-identity.js");

const { RADAR_MODEL_BUDGET_NAMESPACE: NAMESPACE } = require("../../../shared/pipeline-checkpoint-contract.js");

function createPostgresRadarModelBudgetStore({ withClient, artifactLimits }) {
  const artifacts = createPostgresTaskArtifactRepository({ limits: artifactLimits,
    withOwnedTask: (identity, action) => withOwnedBudget(identity, (tx, _key, row) => {
      if (row?.data?.kind === RETIRED_MODEL_BUDGET_KIND) return retiredBudgetFailure();
      return action(tx);
    }, true) });
  async function withExecutionCandidate(execution, action) {
    if (!execution?.jobId || !execution?.leaseId) return conflict("Model budget execution identity is incomplete");
    return withClient(client => withTransaction(client, async tx => {
      const owned = await lockJobExecutionWithClient(tx, execution);
      if (!owned.ok) return owned;
      const rows = await tx.query(`SELECT candidate_key, data FROM wiki_financing_radar_candidates
        WHERE data->>'autoIngestJobId'=$1 ORDER BY candidate_key LIMIT 2 FOR UPDATE`, [execution.jobId]);
      if (rows.rows?.length !== 1) return Result.fail("任务未唯一绑定雷达候选，不能推断预算身份", {
        code: "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED", retryable: false
      });
      const stillOwned = await lockJobExecutionWithClient(tx, execution);
      if (!stillOwned.ok) return stillOwned;
      return action(tx, rows.rows[0]);
    }));
  }

  function readRadarClassificationBudgetBinding(execution) {
    return readPublishedEntryBudgetBinding(execution, "classification-job");
  }

  function readRadarCeoRecoveryBudgetBinding(execution) {
    return readPublishedEntryBudgetBinding(execution, "ceo-recovery-job");
  }

  function readRadarFactAuditBudgetBinding(execution) {
    return readPublishedEntryBudgetBinding(execution, "fact-audit-job");
  }

  function readRadarRelationBudgetBinding(execution) {
    return readPublishedEntryBudgetBinding(execution, "relation-projection");
  }

  function readRadarRemediationBudgetBinding(execution) {
    return readPublishedEntryBudgetBinding(execution, "remediation-job");
  }

  function readRadarPersonEnrichmentBudgetBinding(execution) {
    return readPublishedEntryBudgetBinding(execution, "person-enrichment-job");
  }

  function readPublishedEntryBudgetBinding(execution, kind) {
    if (!execution?.jobId || !execution?.leaseId || !execution?.entryId) return Promise.resolve(conflict("Published entry identity is incomplete"));
    return withClient(client => withTransaction(client, async tx => {
      const owned = await lockPublishedEntryExecution(tx, { ...execution, kind });
      if (!owned.ok) return owned;
      const binding = await readRadarPublishedEntryBudgetOwner(tx, { ...execution, kind });
      if (!binding.ok) return binding;
      const sources = binding.row ? [] : (await tx.query(
        "SELECT data FROM wiki_sources_core WHERE id=ANY($1::text[])", [binding.entry.sourceIds || []]
      )).rows.map(row => row.data);
      if (!binding.row && sources.length !== new Set(binding.entry.sourceIds || []).size) {
        return conflict("Published entry source provenance is incomplete");
      }
      const stillOwned = await lockPublishedEntryExecution(tx, { ...execution, kind });
      if (!stillOwned.ok) return stillOwned;
      if (kind === "remediation-job") {
        const chain = await checkRemediationExecutionChain(tx, execution.jobId, binding.job.payload);
        if (!chain.ok) return chain;
      }
      return Result.ok({ entry: binding.entry, sources, candidate: binding.row
        ? { ...binding.row.data, storageKey: binding.row.candidate_key } : null });
    }));
  }

  function readRadarModelBudgetCandidate(execution) {
    return withExecutionCandidate(execution, async (_tx, row) => Result.ok({
      candidate: { ...row.data, storageKey: row.candidate_key }
    }));
  }

  function bindRadarModelBudgetIdentity(execution, candidate, taskId) {
    if (!taskId || !candidate?.storageKey) return Promise.resolve(conflict("Model budget candidate identity is incomplete"));
    return withExecutionCandidate(execution, async (tx, row) => {
      if (row.candidate_key !== candidate.storageKey) return conflict("Model budget candidate binding changed");
      if (row.data.autoIngestTaskId === taskId) return Result.ok({ candidate: { ...row.data, storageKey: row.candidate_key } });
      if (row.data.autoIngestTaskId) return conflict("Model budget business identity cannot be replaced");
      const saved = await tx.query(`UPDATE wiki_financing_radar_candidates
        SET data=data || jsonb_build_object('autoIngestTaskId', $2::text), version=version+1, updated_at=clock_timestamp()
        WHERE candidate_key=$1 AND (data - 'storageKey')=($3::jsonb - 'storageKey')
          AND data->>'autoIngestJobId'=$4
        RETURNING data`, [candidate.storageKey, taskId, JSON.stringify(candidate), execution.jobId]);
      return saved.rows?.length ? Result.ok({ candidate: { ...saved.rows[0].data, storageKey: candidate.storageKey } })
        : conflict("Model budget candidate snapshot changed");
    });
  }

  async function withOwnedBudget(identity, action, revalidateAfter = false) {
    const candidateWork = identity?.kind === "candidate-work";
    const scanWork = identity?.kind === "scan-job";
    const publishedEntryWork = ["classification-job", "fact-audit-job", "remediation-job", "relation-projection", "ceo-recovery-job", "person-enrichment-job"].includes(identity?.kind);
    if (identity?.kind && !["candidate-work", "scan-job", "classification-job", "fact-audit-job", "remediation-job", "relation-projection", "ceo-recovery-job", "person-enrichment-job"].includes(identity.kind)) {
      return conflict("Unsupported model budget execution kind");
    }
    const ownerId = scanWork ? identity.jobId : identity?.candidateKey;
    if (!identity?.taskId || !ownerId || !identity?.leaseId || (!candidateWork && !identity?.jobId)
      || (scanWork && identity.taskId !== radarScanTaskId(identity.jobId))) {
      return conflict("Model budget execution identity is incomplete");
    }
    return withClient(client => withTransaction(client, async (tx, { rollback }) => {
      const owned = candidateWork ? await lockRadarCandidateExecution(tx, identity) : await lockPublishedEntryExecution(tx, identity);
      if (!owned.ok) return owned;
      const publishedEntry = publishedEntryWork ? await lockRadarPublishedEntryBudgetOwner(tx, identity) : null;
      if (publishedEntry && !publishedEntry.ok) return publishedEntry;
      const candidate = publishedEntryWork ? { rows: [publishedEntry.row] }
        : scanWork ? await tx.query("SELECT job_type, data FROM wiki_jobs WHERE id=$1", [identity.jobId])
        : candidateWork ? { rows: [owned.row] } : await tx.query(`SELECT data FROM wiki_financing_radar_candidates
        WHERE candidate_key=$1 FOR UPDATE`, [identity.candidateKey]);
      const data = candidate.rows?.[0]?.data;
      if (scanWork ? candidate.rows?.[0]?.job_type !== "financing-radar-scan"
        : data?.autoIngestTaskId !== identity.taskId || (!candidateWork && !publishedEntryWork && data?.autoIngestJobId !== identity.jobId)) {
        return conflict("Model budget task or candidate binding changed");
      }
      const key = `${NAMESPACE}:${identity.taskId}`;
      const existing = await tx.query(`SELECT data, revision, owner_id, namespace, owner_type
        FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1 FOR UPDATE`, [key]);
      const row = existing.rows?.[0];
      if (publishedEntryWork && !row) return Result.fail("发布后任务缺少原业务预算账本，不能重新授予额度", {
        code: "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED", retryable: false
      });
      if (publishedEntryWork && row?.owner_type !== "radar_candidate") return conflict("Published entry budget owner type changed");
      if (row && (row.owner_id !== ownerId || row.namespace !== NAMESPACE
        || (scanWork && row.owner_type !== "radar_scan"))) {
        return conflict("Model budget belongs to another candidate");
      }
      // Candidate/checkpoint locks may have waited past expiry after locking the job.
      const stillOwned = candidateWork ? await lockRadarCandidateExecution(tx, identity) : await lockPublishedEntryExecution(tx, identity);
      if (!stillOwned.ok) return stillOwned;
      if (!revalidateAfter && !["remediation-job", "relation-projection", "ceo-recovery-job"].includes(identity.kind)) return action(tx, key, row, scanWork ? { ...data, autoIngestJobId: identity.jobId } : data);
      if (identity.kind === "remediation-job") {
        const chain = await checkRemediationExecutionChain(tx, identity.jobId, publishedEntry.job.payload);
        if (!chain.ok) return chain;
      }
      const result = await action(tx, key, row, data);
      const afterWrite = candidateWork ? await lockRadarCandidateExecution(tx, identity) : await lockPublishedEntryExecution(tx, identity);
      if (!afterWrite.ok) return rollback(afterWrite);
      if (identity.kind !== "remediation-job") return result;
      const afterChain = await checkRemediationExecutionChain(tx, identity.jobId, publishedEntry.job.payload);
      return afterChain.ok ? result : rollback(afterChain);
    }));
  }

  function bindRadarCandidateModelBudgetIdentity(work, candidate, taskId) {
    if (!taskId || candidate?.storageKey !== work?.candidateKey) return Promise.resolve(conflict("Candidate budget identity is incomplete"));
    return withClient(client => withTransaction(client, async tx => {
      const owned = await lockRadarCandidateExecution(tx, work);
      if (!owned.ok) return owned;
      if (owned.row.data.autoIngestTaskId === taskId) return Result.ok({ claim: {
        candidate: { ...owned.row.data, storageKey: work.candidateKey }, work: { ...work }
      } });
      if (owned.row.data.autoIngestTaskId) return conflict("Model budget business identity cannot be replaced");
      const saved = await tx.query(`UPDATE wiki_financing_radar_candidates SET
        data=jsonb_set(data || jsonb_build_object('autoIngestTaskId', $2::text), '{workflowWork}',
          COALESCE(data->'workflowWork', '{}'::jsonb) || jsonb_build_object('version', version+1)),
        version=version+1, updated_at=clock_timestamp()
        WHERE candidate_key=$1 AND (data - 'storageKey')=($3::jsonb - 'storageKey')
          AND lease_expires_at > clock_timestamp() RETURNING data, version`,
      [work.candidateKey, taskId, JSON.stringify(candidate)]);
      const row = saved.rows?.[0];
      return row ? Result.ok({ claim: { candidate: { ...row.data, storageKey: work.candidateKey },
        work: { ...work, version: Number(row.version) } } }) : conflict("Candidate budget binding changed");
    }));
  }

  async function readRadarModelBudget(identity) {
    try {
      return await withOwnedBudget(identity, async (_tx, _key, row, candidate) => Result.ok({
        checkpoint: row?.data || null, revision: row ? Number(row.revision) : null, candidate
      }));
    } catch (error) {
      if (classifyPostgresFailure(error, "query") !== "database_unavailable") throw error;
      return Result.fail(error, { code: "RADAR_MODEL_BUDGET_TEMPORARILY_UNAVAILABLE",
        causeCode: error.code, retryable: true });
    }
  }

  function writeRadarModelBudget(identity, checkpoint, { expectedRevision = null } = {}) {
    if (checkpoint?.taskId !== identity?.taskId) return Promise.resolve(conflict("Model budget checkpoint identity changed"));
    return withOwnedBudget(identity, async (tx, key, row) => {
      if (row?.data?.kind === RETIRED_MODEL_BUDGET_KIND) return retiredBudgetFailure();
      if ((row ? Number(row.revision) : null) !== expectedRevision) return conflict("Model budget revision changed");
      let saved;
      if (row) {
        saved = await tx.query(`UPDATE wiki_pipeline_stage_checkpoints
          SET data=$2::jsonb, revision=revision+1, updated_at=clock_timestamp()
          WHERE task_id=$1 AND revision=$3 RETURNING revision`, [key, JSON.stringify(checkpoint), expectedRevision]);
      } else {
        saved = await tx.query(`INSERT INTO wiki_pipeline_stage_checkpoints
          (task_id, namespace, owner_type, owner_id, status, design_version, data, revision)
          VALUES ($1, $2, $5, $3, 'running', '1', $4::jsonb, 1)
          ON CONFLICT (task_id) DO NOTHING RETURNING revision`,
        [key, NAMESPACE, identity.kind === "scan-job" ? identity.jobId : identity.candidateKey, JSON.stringify(checkpoint),
          identity.kind === "scan-job" ? "radar_scan" : "radar_candidate"]);
      }
      return saved.rows?.length ? Result.ok({ revision: Number(saved.rows[0].revision) })
        : conflict("Model budget revision changed");
    });
  }

  return { findRadarModelArtifact: artifacts.find, readRadarModelArtifact: artifacts.read, writeRadarModelArtifact: artifacts.write, readRadarCeoRecoveryBudgetBinding, readRadarPersonEnrichmentBudgetBinding, readRadarRelationBudgetBinding, readRadarRemediationBudgetBinding, readRadarFactAuditBudgetBinding, readRadarClassificationBudgetBinding, readRadarModelBudget, writeRadarModelBudget, readRadarModelBudgetCandidate, bindRadarModelBudgetIdentity,
    bindRadarCandidateModelBudgetIdentity };
}

function retiredBudgetFailure() {
  return Result.fail("Retired model budget cannot execute or restore task artifacts", {
    code: "RADAR_MODEL_BUDGET_RETIRED", retryable: false
  });
}

function conflict(message) { return Result.fail(message, { conflict: true, code: "RADAR_MODEL_BUDGET_CONFLICT", retryable: false }); }

module.exports = { createPostgresRadarModelBudgetStore, NAMESPACE };
