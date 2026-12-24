CREATE TABLE IF NOT EXISTS wiki_outbox_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  aggregate_type TEXT NOT NULL,
  aggregate_id TEXT NOT NULL,
  aggregate_revision BIGINT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  correlation_id TEXT NOT NULL,
  causation_id TEXT NOT NULL DEFAULT '',
  producer TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'dispatching', 'delivered', 'dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_by TEXT NOT NULL DEFAULT '',
  claim_expires_at TIMESTAMPTZ,
  last_error TEXT NOT NULL DEFAULT '',
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wiki_outbox_events_dispatch_idx
  ON wiki_outbox_events(status, available_at, occurred_at)
  WHERE status IN ('pending', 'dispatching');

CREATE INDEX IF NOT EXISTS wiki_outbox_events_aggregate_idx
  ON wiki_outbox_events(aggregate_type, aggregate_id, aggregate_revision);

CREATE TABLE IF NOT EXISTS wiki_consumer_inbox (
  consumer TEXT NOT NULL,
  event_id TEXT NOT NULL,
  effect_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'completed')),
  attempts INTEGER NOT NULL DEFAULT 1,
  claimed_by TEXT NOT NULL,
  claim_expires_at TIMESTAMPTZ NOT NULL,
  last_error TEXT NOT NULL DEFAULT '',
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, event_id, effect_key)
);

CREATE INDEX IF NOT EXISTS wiki_consumer_inbox_lease_idx
  ON wiki_consumer_inbox(status, claim_expires_at)
  WHERE status = 'processing';
