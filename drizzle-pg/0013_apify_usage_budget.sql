CREATE TABLE IF NOT EXISTS apify_usage_ledger (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reserved_usd NUMERIC(10,4) NOT NULL CHECK (reserved_usd >= 0),
  actual_usd NUMERIC(10,4),
  status VARCHAR(16) NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'completed', 'unknown')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS apify_usage_ledger_created_at_idx
  ON apify_usage_ledger (created_at DESC);
