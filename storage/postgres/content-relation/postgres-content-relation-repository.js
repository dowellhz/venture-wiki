"use strict";

const { createRelationModelBudgetRepository } = require("./postgres-relation-model-budget-repository.js");
const { createRelationModelCheckpointRepository } = require("./postgres-relation-model-checkpoint-repository.js");
const { createRelationLateArtifactRepository } = require("./postgres-relation-late-artifact-repository.js");

const { withRelationExecutionTransaction } = require("./postgres-relation-execution-guard.js");
const { Result } = require("../../../shared/result.js");
const { rollback, withTransaction } = require("../../../shared/unit-of-work.js");
const { mapRelationRow } = require("./postgres-content-relation-row-mapper.js");
const { createPostgresRelationReadRepository } = require("./postgres-content-relation-read-repository.js");
const { createPostgresRelationProjectionTaskRepository } = require("./postgres-relation-projection-task-repository.js");
const { createPostgresRelationProjectionMonitorRepository } = require("./postgres-relation-projection-monitor-repository.js");
const {
  createPostgresRelationCandidateRepository
} = require("./postgres-relation-candidate-repository.js");
const {
  createPostgresContentRelationSourceEvidenceRepository
} = require("./postgres-content-relation-source-evidence-repository.js");
const {
  createPostgresContentConnectionCandidateRepository
} = require("./postgres-content-connection-candidate-repository.js");
const { createPostgresContentConnectionCanaryRepository } = require("./postgres-content-connection-canary-repository.js");
const { createPostgresContentRelationNodeRepository } = require("./postgres-content-relation-node-repository.js");
const { createPostgresRelationLintSnapshotRepository } = require("./postgres-relation-lint-snapshot-repository.js");
const {
  insertEvidence,
  upsertAssertion,
  upsertNode
} = require("./postgres-content-relation-write.js");

function createPostgresContentRelationRepository({ postgresWikiStore } = {}) {
  const relationReadRepository = createPostgresRelationReadRepository({ postgresWikiStore });
  const taskRepository = createPostgresRelationProjectionTaskRepository({ postgresWikiStore });
  const projectionMonitorRepository = createPostgresRelationProjectionMonitorRepository({ postgresWikiStore });
  const candidateRepository = createPostgresRelationCandidateRepository({ postgresWikiStore });
  const sourceEvidenceRepository = createPostgresContentRelationSourceEvidenceRepository({
    postgresWikiStore
  });
  const connectionCandidateRepository = createPostgresContentConnectionCandidateRepository({
    postgresWikiStore
  });
  const connectionCanaryRepository = createPostgresContentConnectionCanaryRepository({
    postgresWikiStore
  });
  const nodeRepository = createPostgresContentRelationNodeRepository({ postgresWikiStore });
  const lintSnapshotRepository = createPostgresRelationLintSnapshotRepository({ postgresWikiStore });
  async function replaceProjection({
    ownerType,
    ownerId,
    projectorKey,
    sourceRevision,
    projectionVersion = "",
    projectedAt,
    nodes = [],
    assertions = [],
    evidence = [],
    relationExecution,
    ownerUpdatedAt,
    fundingRevision
  } = {}) {
    if (!postgresWikiStore?.withClient) return Result.fail("content relation repository requires Postgres");
    return withRelationExecutionTransaction(postgresWikiStore, relationExecution,
      { ownerType, ownerId, projectorKey, ownerUpdatedAt, fundingRevision }, async (tx) => {
      if (ownerType === "wiki_entry") {
        const owner = await tx.query(`
          SELECT id
          FROM wiki_entries
          WHERE id = $1
          FOR KEY SHARE
        `, [ownerId]);
        if (!owner.rows?.length) return rollback(Result.fail("Entry not found"));
      }
      const previous = await tx.query(`
        SELECT id
        FROM content_relation_assertions
        WHERE owner_type = $1 AND owner_id = $2 AND projector_key = $3
        FOR UPDATE
      `, [ownerType, ownerId, projectorKey]);
      const previousIds = (previous.rows || []).map((row) => row.id);
      if (previousIds.length) {
        await tx.query("DELETE FROM content_relation_evidence WHERE assertion_id = ANY($1::text[])", [previousIds]);
      }
      await tx.query(`
        DELETE FROM content_relation_assertions
        WHERE owner_type = $1 AND owner_id = $2 AND projector_key = $3
      `, [ownerType, ownerId, projectorKey]);
      for (const node of nodes) await upsertNode(tx, node);
      for (const assertion of assertions) await upsertAssertion(tx, assertion, projectedAt);
      for (const item of evidence) await insertEvidence(tx, item);
      await tx.query(`
        INSERT INTO content_relation_projection_runs
          (owner_type, owner_id, projector_key, source_revision, status, projected_at, data)
        VALUES ($1, $2, $3, $4, 'completed', $5, $6::jsonb)
        ON CONFLICT (owner_type, owner_id, projector_key) DO UPDATE SET
          source_revision = EXCLUDED.source_revision,
          status = EXCLUDED.status,
          projected_at = EXCLUDED.projected_at,
          data = EXCLUDED.data,
          updated_at = now()
      `, [
        ownerType,
        ownerId,
        projectorKey,
        sourceRevision || "",
        projectedAt || new Date().toISOString(),
        JSON.stringify({
          nodes: nodes.length,
          assertions: assertions.length,
          evidence: evidence.length,
          projectionVersion: String(projectionVersion || "")
        })
      ]);
      return {
        ok: true,
        ownerType,
        ownerId,
        projectorKey,
        nodes: nodes.length,
        assertions: assertions.length,
        evidence: evidence.length
      };
    });
  }

  async function retractOwner(ownerType, ownerId) {
    if (!postgresWikiStore?.withClient) return Result.fail("content relation repository requires Postgres");
    return postgresWikiStore.withClient((client) => withTransaction(client, async (tx) => {
      const assertions = await tx.query(`
        UPDATE content_relation_assertions
        SET lifecycle_status = 'retracted', updated_at = now()
        WHERE owner_type = $1 AND owner_id = $2 AND lifecycle_status <> 'retracted'
        RETURNING id
      `, [ownerType, ownerId]);
      const canonicalRefType = ownerType === "wiki_entry"
        ? "wiki_entry"
        : ownerType === "us_company" ? "us_company" : "";
      const nodes = canonicalRefType
        ? await tx.query(`
            UPDATE content_relation_nodes
            SET lifecycle_status = 'inactive', updated_at = now()
            WHERE canonical_ref_type = $1 AND canonical_ref_id = $2
            RETURNING id
          `, [canonicalRefType, ownerId])
        : { rows: [] };
      const tasks = await tx.query(`
        UPDATE content_relation_projection_tasks
        SET status = 'completed',
            next_attempt_at = NULL,
            error = '',
            data = data || '{"retracted":true}'::jsonb,
            updated_at = now()
        WHERE owner_type = $1
          AND owner_id = $2
          AND status IN ('pending', 'failed')
        RETURNING id
      `, [ownerType, ownerId]);
      return Result.ok({
        ownerType,
        ownerId,
        retractedAssertions: assertions.rows?.length || 0,
        inactiveNodes: nodes.rows?.length || 0,
        cancelledTasks: tasks.rows?.length || 0
      });
    }));
  }

  async function readReportEntryIdsByConcept({
    displayType,
    normalizedKey,
    predicate,
    limit = 500
  } = {}) {
    const result = await postgresWikiStore.query(`
      SELECT DISTINCT subject.canonical_ref_id AS entry_id
      FROM content_relation_assertions assertion
      JOIN content_relation_nodes subject ON subject.id = assertion.subject_node_id
      JOIN content_relation_nodes object ON object.id = assertion.object_node_id
      WHERE assertion.lifecycle_status = 'active'
        AND subject.lifecycle_status = 'active'
        AND object.lifecycle_status = 'active'
        AND subject.display_type = 'report'
        AND subject.canonical_ref_type = 'wiki_entry'
        AND subject.canonical_ref_id <> ''
        AND object.display_type = $1
        AND object.normalized_key = $2
        AND assertion.predicate = $3
      ORDER BY subject.canonical_ref_id
      LIMIT $4
    `, [
      String(displayType || "").trim(),
      String(normalizedKey || "").trim(),
      String(predicate || "").trim(),
      Math.max(1, Math.min(Number(limit || 500), 2000))
    ]);
    return (result.rows || []).map((row) => String(row.entry_id || "").trim()).filter(Boolean);
  }

  async function recordProjectionRun({
    ownerType,
    ownerId,
    projectorKey,
    sourceRevision,
    status = "completed",
    projectedAt,
    data = {},
    relationExecution,
    ownerUpdatedAt
  } = {}) {
    const write = async (tx) => {
    await tx.query(`
      INSERT INTO content_relation_projection_runs
        (owner_type, owner_id, projector_key, source_revision, status, projected_at, data)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
      ON CONFLICT (owner_type, owner_id, projector_key) DO UPDATE SET
        source_revision = EXCLUDED.source_revision,
        status = EXCLUDED.status,
        projected_at = EXCLUDED.projected_at,
        data = EXCLUDED.data,
        updated_at = now()
    `, [
      ownerType,
      ownerId,
      projectorKey,
      sourceRevision || "",
      status,
      projectedAt || new Date().toISOString(),
      JSON.stringify(data || {})
    ]);
    return Result.ok({ ownerType, ownerId, projectorKey, sourceRevision, status });
    };
    return relationExecution ? withRelationExecutionTransaction(postgresWikiStore, relationExecution,
      { ownerType, ownerId, projectorKey, ownerUpdatedAt }, write) : write(postgresWikiStore);
  }

  async function retractStaleProjectionAssertions({
    ownerType,
    ownerId,
    projectorKey,
    sourceRevision,
    relationExecution,
    ownerUpdatedAt
  } = {}) {
    const write = async (tx) => {
    const result = await tx.query(`
      UPDATE content_relation_assertions
      SET lifecycle_status = 'retracted', updated_at = now()
      WHERE owner_type = $1
        AND owner_id = $2
        AND projector_key = $3
        AND source_revision <> $4
        AND lifecycle_status = 'active'
      RETURNING id
    `, [ownerType, ownerId, projectorKey, sourceRevision || ""]);
    return Result.ok({ retracted: result.rows?.length || 0 });
    };
    return relationExecution ? withRelationExecutionTransaction(postgresWikiStore, relationExecution,
      { ownerType, ownerId, projectorKey, ownerUpdatedAt }, write) : write(postgresWikiStore);
  }

  return {
    ...createRelationModelCheckpointRepository({ postgresWikiStore }),
    ...createRelationModelBudgetRepository({ postgresWikiStore }),
    ...createRelationLateArtifactRepository({ postgresWikiStore }),
    replaceProjection,
    retractOwner,
    ...relationReadRepository,
    readReportEntryIdsByConcept,
    recordProjectionRun,
    retractStaleProjectionAssertions,
    ...sourceEvidenceRepository,
    ...connectionCandidateRepository,
    ...connectionCanaryRepository,
    ...nodeRepository,
    ...lintSnapshotRepository,
    ...candidateRepository,
    ...taskRepository,
    ...projectionMonitorRepository
  };
}

module.exports = {
  createPostgresContentRelationRepository,
  mapRelationRow
};
