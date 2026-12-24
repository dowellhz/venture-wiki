"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");

function createPostgresContentRelationCleanupRepository({ postgresWikiStore } = {}) {
  async function inspectDisallowedEntities() {
    const result = await postgresWikiStore.query(`
      SELECT
        (SELECT COUNT(*)::int
         FROM content_relation_assertions assertion
         WHERE ${disallowedAssertionSql("assertion")}) AS assertions,
        (SELECT COUNT(*)::int
         FROM content_relation_candidates candidate
         WHERE candidate.predicate = 'entry_uses_source'
            OR candidate.owner_type IN (
              'radar_candidate', 'financing_radar_candidate', 'us_radar_candidate'
            )) AS candidates,
        (SELECT COUNT(*)::int
         FROM content_relation_projection_runs run
         WHERE run.projector_key = 'entry_source_v1') AS projection_runs,
        (SELECT COUNT(*)::int
         FROM content_relation_nodes node
         WHERE ${disallowedNodeSql("node")}) AS nodes
    `);
    return Result.ok({ counts: mapCounts(result.rows?.[0]) });
  }

  async function removeDisallowedEntities() {
    return postgresWikiStore.withClient((client) => withTransaction(client, async (tx) => {
      const assertions = await tx.query(`
        DELETE FROM content_relation_assertions assertion
        WHERE ${disallowedAssertionSql("assertion")}
        RETURNING assertion.id
      `);
      const candidates = await tx.query(`
        DELETE FROM content_relation_candidates candidate
        WHERE candidate.predicate = 'entry_uses_source'
           OR candidate.owner_type IN (
             'radar_candidate', 'financing_radar_candidate', 'us_radar_candidate'
           )
        RETURNING candidate.id
      `);
      const projectionRuns = await tx.query(`
        DELETE FROM content_relation_projection_runs run
        WHERE run.projector_key = 'entry_source_v1'
        RETURNING run.id
      `);
      const nodes = await tx.query(`
        DELETE FROM content_relation_nodes node
        WHERE ${disallowedNodeSql("node")}
          AND NOT EXISTS (
            SELECT 1
            FROM content_relation_assertions assertion
            WHERE assertion.subject_node_id = node.id OR assertion.object_node_id = node.id
          )
        RETURNING node.id
      `);
      return Result.ok({
        counts: {
          assertions: assertions.rowCount || 0,
          candidates: candidates.rowCount || 0,
          projectionRuns: projectionRuns.rowCount || 0,
          nodes: nodes.rowCount || 0
        }
      });
    }));
  }

  return { inspectDisallowedEntities, removeDisallowedEntities };
}

function disallowedAssertionSql(alias) {
  return `${alias}.predicate = 'entry_uses_source'
    OR ${alias}.subject_node_id IN (
      SELECT id FROM content_relation_nodes
      WHERE ${disallowedNodeSql("content_relation_nodes")}
    )
    OR ${alias}.object_node_id IN (
      SELECT id FROM content_relation_nodes
      WHERE ${disallowedNodeSql("content_relation_nodes")}
    )`;
}

function disallowedNodeSql(alias) {
  return `${alias}.display_type IN ('source', 'radar_candidate')
    OR ${alias}.canonical_ref_type IN (
      'source', 'radar_candidate', 'financing_radar_candidate', 'us_radar_candidate'
    )`;
}

function mapCounts(row = {}) {
  return {
    assertions: Number(row.assertions || 0),
    candidates: Number(row.candidates || 0),
    projectionRuns: Number(row.projection_runs || 0),
    nodes: Number(row.nodes || 0)
  };
}

module.exports = {
  createPostgresContentRelationCleanupRepository,
  disallowedAssertionSql,
  disallowedNodeSql,
  mapCounts
};
