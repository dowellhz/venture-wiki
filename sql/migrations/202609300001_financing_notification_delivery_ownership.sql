ALTER TABLE wiki_financing_radar_notify_claims
  ADD COLUMN IF NOT EXISTS claim_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS revision BIGINT NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS wiki_financing_radar_notify_claims_retryable_idx
  ON wiki_financing_radar_notify_claims(updated_at, notify_key)
  WHERE status = 'retryable';
