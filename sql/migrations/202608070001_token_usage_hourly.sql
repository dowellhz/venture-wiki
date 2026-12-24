CREATE TABLE IF NOT EXISTS wiki_token_usage_hourly (
  bucket_start TIMESTAMPTZ NOT NULL,
  usage_domain TEXT NOT NULL DEFAULT '',
  operation TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  input_tokens BIGINT NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens BIGINT NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  total_tokens BIGINT NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
  calls BIGINT NOT NULL DEFAULT 0 CHECK (calls >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (bucket_start, usage_domain, operation, provider, model)
);

LOCK TABLE wiki_audit_events IN SHARE ROW EXCLUSIVE MODE;

INSERT INTO wiki_token_usage_hourly (
  bucket_start,
  usage_domain,
  operation,
  provider,
  model,
  input_tokens,
  output_tokens,
  total_tokens,
  calls,
  updated_at
)
SELECT
  date_trunc('hour', event_at),
  COALESCE(NULLIF(detail->>'domain', ''), NULLIF(detail->>'type', ''), '其他'),
  COALESCE(detail->>'operation', ''),
  COALESCE(detail->>'provider', ''),
  COALESCE(detail->>'model', ''),
  SUM(CASE WHEN COALESCE(detail->>'inputTokens', '') ~ '^[0-9]+$' THEN (detail->>'inputTokens')::bigint ELSE 0 END),
  SUM(CASE WHEN COALESCE(detail->>'outputTokens', '') ~ '^[0-9]+$' THEN (detail->>'outputTokens')::bigint ELSE 0 END),
  SUM(CASE WHEN COALESCE(detail->>'totalTokens', '') ~ '^[0-9]+$' THEN (detail->>'totalTokens')::bigint ELSE 0 END),
  COUNT(*),
  MAX(event_at)
FROM wiki_audit_events
WHERE event_type = 'model.token_usage'
GROUP BY
  date_trunc('hour', event_at),
  COALESCE(NULLIF(detail->>'domain', ''), NULLIF(detail->>'type', ''), '其他'),
  COALESCE(detail->>'operation', ''),
  COALESCE(detail->>'provider', ''),
  COALESCE(detail->>'model', '')
ON CONFLICT (bucket_start, usage_domain, operation, provider, model) DO NOTHING;

CREATE OR REPLACE FUNCTION accumulate_wiki_token_usage_total()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  normalized_domain TEXT;
BEGIN
  IF NEW.event_type <> 'model.token_usage' THEN
    RETURN NEW;
  END IF;

  normalized_domain := COALESCE(NULLIF(NEW.detail->>'domain', ''), NULLIF(NEW.detail->>'type', ''), '其他');

  INSERT INTO wiki_token_usage_totals (
    usage_type,
    operation,
    input_tokens,
    output_tokens,
    total_tokens,
    calls,
    updated_at
  )
  VALUES (
    normalized_domain,
    COALESCE(NEW.detail->>'operation', ''),
    CASE WHEN COALESCE(NEW.detail->>'inputTokens', '') ~ '^[0-9]+$' THEN (NEW.detail->>'inputTokens')::bigint ELSE 0 END,
    CASE WHEN COALESCE(NEW.detail->>'outputTokens', '') ~ '^[0-9]+$' THEN (NEW.detail->>'outputTokens')::bigint ELSE 0 END,
    CASE WHEN COALESCE(NEW.detail->>'totalTokens', '') ~ '^[0-9]+$' THEN (NEW.detail->>'totalTokens')::bigint ELSE 0 END,
    1,
    NEW.event_at
  )
  ON CONFLICT (usage_type, operation) DO UPDATE SET
    input_tokens = wiki_token_usage_totals.input_tokens + EXCLUDED.input_tokens,
    output_tokens = wiki_token_usage_totals.output_tokens + EXCLUDED.output_tokens,
    total_tokens = wiki_token_usage_totals.total_tokens + EXCLUDED.total_tokens,
    calls = wiki_token_usage_totals.calls + 1,
    updated_at = GREATEST(wiki_token_usage_totals.updated_at, EXCLUDED.updated_at);

  INSERT INTO wiki_token_usage_hourly (
    bucket_start,
    usage_domain,
    operation,
    provider,
    model,
    input_tokens,
    output_tokens,
    total_tokens,
    calls,
    updated_at
  )
  VALUES (
    date_trunc('hour', NEW.event_at),
    normalized_domain,
    COALESCE(NEW.detail->>'operation', ''),
    COALESCE(NEW.detail->>'provider', ''),
    COALESCE(NEW.detail->>'model', ''),
    CASE WHEN COALESCE(NEW.detail->>'inputTokens', '') ~ '^[0-9]+$' THEN (NEW.detail->>'inputTokens')::bigint ELSE 0 END,
    CASE WHEN COALESCE(NEW.detail->>'outputTokens', '') ~ '^[0-9]+$' THEN (NEW.detail->>'outputTokens')::bigint ELSE 0 END,
    CASE WHEN COALESCE(NEW.detail->>'totalTokens', '') ~ '^[0-9]+$' THEN (NEW.detail->>'totalTokens')::bigint ELSE 0 END,
    1,
    NEW.event_at
  )
  ON CONFLICT (bucket_start, usage_domain, operation, provider, model) DO UPDATE SET
    input_tokens = wiki_token_usage_hourly.input_tokens + EXCLUDED.input_tokens,
    output_tokens = wiki_token_usage_hourly.output_tokens + EXCLUDED.output_tokens,
    total_tokens = wiki_token_usage_hourly.total_tokens + EXCLUDED.total_tokens,
    calls = wiki_token_usage_hourly.calls + 1,
    updated_at = GREATEST(wiki_token_usage_hourly.updated_at, EXCLUDED.updated_at);

  RETURN NEW;
END;
$$;
