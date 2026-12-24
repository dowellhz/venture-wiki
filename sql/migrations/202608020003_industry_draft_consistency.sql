UPDATE wiki_drafts
SET status = '草稿',
    data = jsonb_set(COALESCE(data, '{}'::jsonb), '{status}', to_jsonb('草稿'::text), true),
    synced_at = now()
WHERE draft_type = '行业'
  AND btrim(COALESCE(status, '')) = '';

WITH fingerprinted AS (
  SELECT
    id,
    title,
    created_at,
    substring(
      COALESCE(data->>'originalPath', '')
      FROM '/[0-9]+-([a-f0-9]{16})-[^/]+$'
    ) AS document_fingerprint
  FROM wiki_drafts
  WHERE draft_type = '行业'
    AND COALESCE(data->>'researchTemplate', data #>> '{researchPlan,template}', '') = 'prospectus_analysis'
), identity_conflicts AS (
  SELECT
    document_fingerprint,
    jsonb_agg(DISTINCT title ORDER BY title) AS conflicting_titles
  FROM fingerprinted
  WHERE document_fingerprint <> ''
  GROUP BY document_fingerprint
  HAVING count(DISTINCT title) > 1
)
UPDATE wiki_drafts AS draft
SET status = 'blocked',
    data = jsonb_set(
      jsonb_set(COALESCE(draft.data, '{}'::jsonb), '{status}', to_jsonb('blocked'::text), true),
      '{researchPlan,identityConflict}',
      jsonb_build_object(
        'status', 'human_review',
        'reason', 'same_prospectus_pdf_has_multiple_titles',
        'documentFingerprint', fingerprinted.document_fingerprint,
        'conflictingTitles', identity_conflicts.conflicting_titles,
        'detectedAt', now()
      ),
      true
    ),
    synced_at = now()
FROM fingerprinted
JOIN identity_conflicts USING (document_fingerprint)
WHERE draft.id = fingerprinted.id
  AND draft.status <> '已发布';

WITH fingerprinted AS (
  SELECT
    id,
    title,
    created_at,
    substring(
      COALESCE(data->>'originalPath', '')
      FROM '/[0-9]+-([a-f0-9]{16})-[^/]+$'
    ) AS document_fingerprint
  FROM wiki_drafts
  WHERE draft_type = '行业'
    AND COALESCE(data->>'researchTemplate', data #>> '{researchPlan,template}', '') = 'prospectus_analysis'
), ranked AS (
  SELECT
    id,
    first_value(id) OVER (
      PARTITION BY title, document_fingerprint
      ORDER BY created_at DESC NULLS LAST, id DESC
    ) AS canonical_draft_id,
    row_number() OVER (
      PARTITION BY title, document_fingerprint
      ORDER BY created_at DESC NULLS LAST, id DESC
    ) AS document_rank
  FROM fingerprinted
  WHERE document_fingerprint <> ''
)
UPDATE wiki_drafts AS draft
SET status = '已退回',
    data = jsonb_set(
      jsonb_set(COALESCE(draft.data, '{}'::jsonb), '{status}', to_jsonb('已退回'::text), true),
      '{researchPlan,supersession}',
      jsonb_build_object(
        'status', 'superseded',
        'reason', 'same_prospectus_pdf',
        'supersededByDraftId', ranked.canonical_draft_id,
        'migratedAt', now()
      ),
      true
    ),
    synced_at = now()
FROM ranked
WHERE draft.id = ranked.id
  AND ranked.document_rank > 1
  AND draft.status <> '已发布';
