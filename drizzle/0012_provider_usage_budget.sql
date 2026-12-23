CREATE TABLE IF NOT EXISTS provider_budget (
  id integer PRIMARY KEY CHECK (id = 1),
  budget_usd numeric(12,6) NOT NULL DEFAULT 0 CHECK (budget_usd >= 0),
  spent_usd numeric(12,6) NOT NULL DEFAULT 0 CHECK (spent_usd >= 0),
  reserved_usd numeric(12,6) NOT NULL DEFAULT 0 CHECK (reserved_usd >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS provider_usage (
  id bigserial PRIMARY KEY,
  user_id integer NULL REFERENCES users(id) ON DELETE SET NULL,
  provider varchar(32) NOT NULL,
  model varchar(191) NOT NULL,
  reserved_usd numeric(12,6) NOT NULL,
  actual_usd numeric(12,6) NOT NULL DEFAULT 0,
  total_tokens integer NOT NULL DEFAULT 0,
  status varchar(24) NOT NULL DEFAULT 'reserved',
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz NULL
);
CREATE INDEX IF NOT EXISTS provider_usage_created_at_idx ON provider_usage (created_at DESC);
CREATE INDEX IF NOT EXISTS provider_usage_user_id_idx ON provider_usage (user_id, created_at DESC);
