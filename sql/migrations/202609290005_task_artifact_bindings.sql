-- Bind request identity in the same transaction as payload persistence.
-- Binding tombstones remain meaningful even after payload retention removes bytes.
ALTER TABLE wiki_task_artifact_owners ADD COLUMN used_bindings INTEGER NOT NULL DEFAULT 0
  CHECK (used_bindings >= 0 AND used_bindings <= max_artifacts);
CREATE TABLE wiki_task_artifact_bindings (
  task_id TEXT NOT NULL REFERENCES wiki_task_artifact_owners(task_id) ON DELETE RESTRICT,
  request_key TEXT NOT NULL CHECK (request_key ~ '^[a-f0-9]{64}$'),
  digest TEXT NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  byte_size BIGINT NOT NULL CHECK (byte_size > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(task_id,request_key)
);
