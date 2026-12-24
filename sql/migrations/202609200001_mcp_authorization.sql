-- OAuth credentials are opaque tokens; only their SHA-256 identifiers are stored.
CREATE TABLE wiki_mcp_authorization (
  kind TEXT NOT NULL CHECK (kind IN ('client', 'pending', 'code', 'grant', 'access', 'refresh')),
  key TEXT NOT NULL,
  data JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (kind, key)
);
CREATE INDEX wiki_mcp_authorization_expiry ON wiki_mcp_authorization(expires_at);
