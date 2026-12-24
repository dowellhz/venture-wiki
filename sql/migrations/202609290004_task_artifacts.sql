-- Quotas are frozen at first use and retained independently from payload retention.
CREATE TABLE wiki_task_artifact_owners (
  task_id TEXT PRIMARY KEY,
  max_artifact_bytes BIGINT NOT NULL CHECK (max_artifact_bytes > 0),
  max_task_bytes BIGINT NOT NULL CHECK (max_task_bytes >= max_artifact_bytes),
  max_artifacts INTEGER NOT NULL CHECK (max_artifacts > 0),
  used_bytes BIGINT NOT NULL DEFAULT 0 CHECK (used_bytes >= 0 AND used_bytes <= max_task_bytes),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_artifacts),
  retired_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE wiki_task_artifacts (
  task_id TEXT NOT NULL REFERENCES wiki_task_artifact_owners(task_id) ON DELETE RESTRICT,
  digest TEXT NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  byte_size BIGINT NOT NULL CHECK (byte_size > 0),
  payload TEXT NOT NULL CHECK (octet_length(payload) = byte_size),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(task_id,digest)
);
