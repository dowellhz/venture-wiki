CREATE TABLE IF NOT EXISTS wiki_company_directory_taxonomy (
  state_key TEXT PRIMARY KEY,
  taxonomy JSONB NOT NULL DEFAULT '[]'::jsonb,
  revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (jsonb_typeof(taxonomy) = 'array')
);

INSERT INTO wiki_company_directory_taxonomy (
  state_key,
  taxonomy,
  revision,
  updated_at
)
SELECT
  'default',
  value,
  1,
  now()
FROM wiki_app_state
WHERE key = 'companyTaxonomy'
  AND jsonb_typeof(value) = 'array'
  AND jsonb_array_length(value) > 0
ON CONFLICT (state_key) DO NOTHING;
