CREATE TABLE IF NOT EXISTS wiki_auth_state (
  state_key TEXT PRIMARY KEY,
  users JSONB NOT NULL DEFAULT '[]'::jsonb,
  auth_sessions JSONB NOT NULL DEFAULT '[]'::jsonb,
  revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (jsonb_typeof(users) = 'array'),
  CHECK (jsonb_typeof(auth_sessions) = 'array')
);

INSERT INTO wiki_auth_state (
  state_key,
  users,
  auth_sessions,
  revision,
  updated_at
)
SELECT
  'default',
  CASE WHEN jsonb_typeof(users.value) = 'array' THEN users.value ELSE '[]'::jsonb END,
  CASE WHEN jsonb_typeof(sessions.value) = 'array' THEN sessions.value ELSE '[]'::jsonb END,
  1,
  now()
FROM (SELECT 1) seed
LEFT JOIN wiki_app_state users ON users.key = 'users'
LEFT JOIN wiki_app_state sessions ON sessions.key = 'authSessions'
ON CONFLICT (state_key) DO NOTHING;
