"use strict";

function existingCompanyNamesCteSql() {
  return `WITH existing_company_names AS MATERIALIZED (
    SELECT title AS company_name
    FROM wiki_entries
    WHERE entry_type = '公司'
    UNION
    SELECT alias.company_name
    FROM wiki_entries entry
    CROSS JOIN LATERAL jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(entry.data->'companyAliases') = 'array'
        THEN entry.data->'companyAliases' ELSE '[]'::jsonb END
      || CASE WHEN jsonb_typeof(entry.data->'aliases') = 'array'
        THEN entry.data->'aliases' ELSE '[]'::jsonb END
    ) alias(company_name)
    WHERE entry.entry_type = '公司'
  )`;
}

function visibleCompanyCandidateSql() {
  return `(
    candidate.company_name NOT IN (
      SELECT existing.company_name
      FROM existing_company_names existing
      WHERE existing.company_name IS NOT NULL
    )
    OR COALESCE(candidate.data->>'autoIngestDraftId', '') <> ''
    OR COALESCE(candidate.data #>> '{workflow,stage}', candidate.workflow_stage, '') IN (
      'generating',
      'draft_recoverable',
      'manual_review'
    )
  )`;
}

module.exports = { existingCompanyNamesCteSql, visibleCompanyCandidateSql };
