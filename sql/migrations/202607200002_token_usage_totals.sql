CREATE TABLE IF NOT EXISTS wiki_token_usage_totals (
  usage_type TEXT NOT NULL DEFAULT '',
  operation TEXT NOT NULL DEFAULT '',
  input_tokens BIGINT NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens BIGINT NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  total_tokens BIGINT NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
  calls BIGINT NOT NULL DEFAULT 0 CHECK (calls >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (usage_type, operation)
);

LOCK TABLE wiki_audit_events IN SHARE ROW EXCLUSIVE MODE;

INSERT INTO wiki_token_usage_totals (
  usage_type,
  operation,
  input_tokens,
  output_tokens,
  total_tokens,
  calls,
  updated_at
)
SELECT
  COALESCE(detail->>'type', ''),
  COALESCE(detail->>'operation', ''),
  SUM(
    CASE
      WHEN COALESCE(detail->>'inputTokens', '') ~ '^[0-9]+$'
        THEN (detail->>'inputTokens')::bigint
      ELSE 0
    END
  ),
  SUM(
    CASE
      WHEN COALESCE(detail->>'outputTokens', '') ~ '^[0-9]+$'
        THEN (detail->>'outputTokens')::bigint
      ELSE 0
    END
  ),
  SUM(
    CASE
      WHEN COALESCE(detail->>'totalTokens', '') ~ '^[0-9]+$'
        THEN (detail->>'totalTokens')::bigint
      ELSE 0
    END
  ),
  COUNT(*),
  MAX(event_at)
FROM wiki_audit_events
WHERE event_type = 'model.token_usage'
GROUP BY COALESCE(detail->>'type', ''), COALESCE(detail->>'operation', '')
ON CONFLICT (usage_type, operation) DO NOTHING;

CREATE OR REPLACE FUNCTION accumulate_wiki_token_usage_total()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.event_type <> 'model.token_usage' THEN
    RETURN NEW;
  END IF;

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
    COALESCE(NEW.detail->>'type', ''),
    COALESCE(NEW.detail->>'operation', ''),
    CASE
      WHEN COALESCE(NEW.detail->>'inputTokens', '') ~ '^[0-9]+$'
        THEN (NEW.detail->>'inputTokens')::bigint
      ELSE 0
    END,
    CASE
      WHEN COALESCE(NEW.detail->>'outputTokens', '') ~ '^[0-9]+$'
        THEN (NEW.detail->>'outputTokens')::bigint
      ELSE 0
    END,
    CASE
      WHEN COALESCE(NEW.detail->>'totalTokens', '') ~ '^[0-9]+$'
        THEN (NEW.detail->>'totalTokens')::bigint
      ELSE 0
    END,
    1,
    NEW.event_at
  )
  ON CONFLICT (usage_type, operation) DO UPDATE SET
    input_tokens = wiki_token_usage_totals.input_tokens + EXCLUDED.input_tokens,
    output_tokens = wiki_token_usage_totals.output_tokens + EXCLUDED.output_tokens,
    total_tokens = wiki_token_usage_totals.total_tokens + EXCLUDED.total_tokens,
    calls = wiki_token_usage_totals.calls + 1,
    updated_at = GREATEST(wiki_token_usage_totals.updated_at, EXCLUDED.updated_at);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS wiki_token_usage_total_insert ON wiki_audit_events;

CREATE TRIGGER wiki_token_usage_total_insert
AFTER INSERT ON wiki_audit_events
FOR EACH ROW
EXECUTE FUNCTION accumulate_wiki_token_usage_total();
