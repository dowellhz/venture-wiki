CREATE TABLE IF NOT EXISTS wiki_research_graph_knowledge_state (
  state_key TEXT PRIMARY KEY,
  knowledge JSONB NOT NULL DEFAULT '{}'::jsonb,
  revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO wiki_research_graph_knowledge_state (
  state_key,
  knowledge,
  revision,
  updated_at
)
SELECT
  'default',
  value,
  1,
  now()
FROM wiki_app_state
WHERE key = 'researchGraphKnowledge'
  AND jsonb_typeof(value) = 'object'
ON CONFLICT (state_key) DO NOTHING;
