"use strict";

const { mapRelationRow } = require("./postgres-content-relation-row-mapper.js");

function createPostgresRelationReadRepository({ postgresWikiStore } = {}) {
  async function readEntityRelations({ refType, refId, includeInactive = false, limit = 100 } = {}) {
    const safeLimit = Math.max(1, Math.min(Number(limit || 100), 2000));
    const result = await postgresWikiStore.query(`
      WITH target AS (
        SELECT id
        FROM content_relation_nodes
        WHERE canonical_ref_type = $1 AND canonical_ref_id = $2
          AND ($3::boolean OR lifecycle_status = 'active')
          AND display_type NOT IN ('source', 'radar_candidate')
          AND canonical_ref_type NOT IN (
            'source', 'radar_candidate', 'financing_radar_candidate', 'us_radar_candidate'
          )
        LIMIT 1
      )
      SELECT
        assertion.*,
        subject.display_type AS subject_display_type,
        subject.label AS subject_label,
        subject.canonical_ref_type AS subject_ref_type,
        subject.canonical_ref_id AS subject_ref_id,
        subject.lifecycle_status AS subject_lifecycle_status,
        object.display_type AS object_display_type,
        object.label AS object_label,
        object.canonical_ref_type AS object_ref_type,
        object.canonical_ref_id AS object_ref_id,
        object.lifecycle_status AS object_lifecycle_status,
        COALESCE(evidence.summary, '[]'::jsonb) AS evidence
      FROM content_relation_assertions assertion
      JOIN content_relation_nodes subject ON subject.id = assertion.subject_node_id
      JOIN content_relation_nodes object ON object.id = assertion.object_node_id
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object(
          'id', item.id,
          'evidenceType', item.evidence_type,
          'sourceId', item.source_id,
          'entryId', item.entry_id,
          'section', item.section,
          'url', item.url,
          'quote', item.quote,
          'sourceStrength', item.source_strength,
          'data', item.data
        ) ORDER BY item.created_at, item.id) AS summary
        FROM content_relation_evidence item
        WHERE item.assertion_id = assertion.id
          AND item.lifecycle_status = 'active'
      ) evidence ON true
      WHERE (assertion.subject_node_id = (SELECT id FROM target)
          OR assertion.object_node_id = (SELECT id FROM target))
        AND ($3::boolean OR assertion.lifecycle_status = 'active')
        AND ($3::boolean OR (
          subject.lifecycle_status = 'active'
          AND object.lifecycle_status = 'active'
        ))
        AND subject.display_type NOT IN ('source', 'radar_candidate')
        AND object.display_type NOT IN ('source', 'radar_candidate')
        AND subject.canonical_ref_type NOT IN (
          'source', 'radar_candidate', 'financing_radar_candidate', 'us_radar_candidate'
        )
        AND object.canonical_ref_type NOT IN (
          'source', 'radar_candidate', 'financing_radar_candidate', 'us_radar_candidate'
        )
      ORDER BY assertion.updated_at DESC, assertion.id
      LIMIT $4
    `, [refType, refId, Boolean(includeInactive), safeLimit]);
    return (result.rows || []).map(mapRelationRow);
  }

  async function countEntityRelationGroups({ refType, refId, includeInactive = false } = {}) {
    const result = await postgresWikiStore.query(`
      WITH target AS (
        SELECT id
        FROM content_relation_nodes
        WHERE canonical_ref_type = $1 AND canonical_ref_id = $2
          AND ($3::boolean OR lifecycle_status = 'active')
          AND display_type NOT IN ('source', 'radar_candidate')
        LIMIT 1
      )
      SELECT COUNT(*)::int AS total
      FROM (
        SELECT assertion.subject_node_id, assertion.predicate, assertion.object_node_id,
          CASE WHEN assertion.predicate = 'person_current_role_at_company'
            THEN '' ELSE COALESCE(assertion.scope_key, '') END AS aggregation_scope
        FROM content_relation_assertions assertion
        JOIN content_relation_nodes subject ON subject.id = assertion.subject_node_id
        JOIN content_relation_nodes object ON object.id = assertion.object_node_id
        WHERE (assertion.subject_node_id = (SELECT id FROM target)
            OR assertion.object_node_id = (SELECT id FROM target))
          AND ($3::boolean OR assertion.lifecycle_status = 'active')
          AND ($3::boolean OR (
            subject.lifecycle_status = 'active'
            AND object.lifecycle_status = 'active'
          ))
          AND subject.display_type NOT IN ('source', 'radar_candidate')
          AND object.display_type NOT IN ('source', 'radar_candidate')
          AND subject.canonical_ref_type NOT IN (
            'source', 'radar_candidate', 'financing_radar_candidate', 'us_radar_candidate'
          )
          AND object.canonical_ref_type NOT IN (
            'source', 'radar_candidate', 'financing_radar_candidate', 'us_radar_candidate'
          )
        GROUP BY assertion.subject_node_id, assertion.predicate, assertion.object_node_id,
          CASE WHEN assertion.predicate = 'person_current_role_at_company'
            THEN '' ELSE COALESCE(assertion.scope_key, '') END
      ) grouped
    `, [refType, refId, Boolean(includeInactive)]);
    return Number(result.rows?.[0]?.total || 0);
  }

  async function readQualitySnapshot() {
    const result = await postgresWikiStore.query(`
      SELECT
        (SELECT COUNT(*)::int FROM content_relation_assertions WHERE lifecycle_status = 'active') AS active_assertions,
        (SELECT COUNT(*)::int FROM content_relation_assertions
          WHERE lifecycle_status = 'active'
            AND (
              COALESCE(data->>'conflicted', 'false') = 'true'
              OR LOWER(COALESCE(data->>'polarity', data->>'assertionPolarity', '')) IN
                ('contradict', 'contradicts', 'negative', 'refute', 'refutes')
            )) AS conflicted_assertions,
        (SELECT COUNT(*)::int FROM content_relation_assertions assertion
          WHERE assertion.lifecycle_status = 'active'
            AND NOT EXISTS (
              SELECT 1 FROM content_relation_evidence evidence
              WHERE evidence.assertion_id = assertion.id
                AND evidence.lifecycle_status = 'active'
            )) AS evidence_less_assertions,
        (SELECT COUNT(*)::int FROM content_relation_candidates WHERE status = 'pending') AS pending_candidates,
        COALESCE((
          SELECT array_agg(DISTINCT object.canonical_ref_id)
          FROM content_relation_assertions assertion
          JOIN content_relation_nodes subject ON subject.id = assertion.subject_node_id
          JOIN content_relation_nodes object ON object.id = assertion.object_node_id
          WHERE assertion.lifecycle_status = 'active'
            AND subject.display_type = 'person'
            AND object.display_type = 'company'
            AND object.canonical_ref_type = 'wiki_entry'
            AND assertion.predicate IN (
              'person_current_role_at_company',
              'person_founded_company',
              'person_associated_with_company'
            )
        ), ARRAY[]::text[]) AS company_person_ids,
        COALESCE((
          SELECT array_agg(DISTINCT subject.canonical_ref_id)
          FROM content_relation_assertions assertion
          JOIN content_relation_nodes subject ON subject.id = assertion.subject_node_id
          JOIN content_relation_nodes object ON object.id = assertion.object_node_id
          WHERE assertion.lifecycle_status = 'active'
            AND subject.display_type = 'person'
            AND subject.canonical_ref_type = 'wiki_entry'
            AND object.display_type = 'company'
            AND assertion.predicate IN (
              'person_current_role_at_company',
              'person_founded_company',
              'person_associated_with_company'
            )
        ), ARRAY[]::text[]) AS person_company_ids,
        COALESCE((
          SELECT array_agg(DISTINCT subject.canonical_ref_id)
          FROM content_relation_assertions assertion
          JOIN content_relation_nodes subject ON subject.id = assertion.subject_node_id
          JOIN content_relation_nodes object ON object.id = assertion.object_node_id
          WHERE assertion.lifecycle_status = 'active'
            AND assertion.predicate = 'company_classified_as_industry'
            AND subject.display_type = 'company'
            AND subject.canonical_ref_type = 'wiki_entry'
            AND object.display_type = 'industry'
        ), ARRAY[]::text[]) AS company_industry_ids
    `);
    const row = result.rows?.[0] || {};
    return {
      activeAssertions: Number(row.active_assertions || 0),
      conflictedAssertions: Number(row.conflicted_assertions || 0),
      evidenceLessAssertions: Number(row.evidence_less_assertions || 0),
      pendingCandidates: Number(row.pending_candidates || 0),
      companyPersonIds: Array.isArray(row.company_person_ids) ? row.company_person_ids : [],
      personCompanyIds: Array.isArray(row.person_company_ids) ? row.person_company_ids : [],
      companyIndustryIds: Array.isArray(row.company_industry_ids) ? row.company_industry_ids : []
    };
  }

  return { readEntityRelations, countEntityRelationGroups, readQualitySnapshot };
}

module.exports = { createPostgresRelationReadRepository };
