-- Lead Hunter completion: extended prospect fields, discovery jobs, owner pricing.

ALTER TABLE lead_prospects
  ADD COLUMN IF NOT EXISTS contact_page text,
  ADD COLUMN IF NOT EXISTS qualification_reason text,
  ADD COLUMN IF NOT EXISTS outreach_channel varchar(32),
  ADD COLUMN IF NOT EXISTS last_outreach_at timestamptz,
  ADD COLUMN IF NOT EXISTS normalized_name varchar(255),
  ADD COLUMN IF NOT EXISTS normalized_domain varchar(255);

CREATE INDEX IF NOT EXISTS lead_prospects_user_country_idx ON lead_prospects (user_id, country);
CREATE INDEX IF NOT EXISTS lead_prospects_user_category_idx ON lead_prospects (user_id, category);
CREATE INDEX IF NOT EXISTS lead_prospects_normalized_name_idx ON lead_prospects (user_id, normalized_name);

CREATE TABLE IF NOT EXISTS lead_discovery_jobs (
  id bigserial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  country varchar(80) NOT NULL,
  city varchar(120) NOT NULL,
  category varchar(32) NOT NULL DEFAULT 'all',
  daily_target integer NOT NULL DEFAULT 40,
  discovered_today integer NOT NULL DEFAULT 0,
  status varchar(24) NOT NULL DEFAULT 'idle',
  last_error text,
  last_run_at timestamptz,
  run_date date NOT NULL DEFAULT (CURRENT_DATE),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lead_discovery_jobs_user_market_unique UNIQUE (user_id, country, city, category)
);

CREATE INDEX IF NOT EXISTS lead_discovery_jobs_user_status_idx ON lead_discovery_jobs (user_id, status);

CREATE TABLE IF NOT EXISTS lead_service_prices (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  service_key varchar(64) NOT NULL,
  label varchar(120) NOT NULL,
  normal_ngn integer NOT NULL,
  discount_ngn integer,
  discount_alt_ngn integer,
  published boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lead_service_prices_user_key_unique UNIQUE (user_id, service_key)
);

CREATE TABLE IF NOT EXISTS lead_outreach_log (
  id bigserial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lead_id bigint NOT NULL REFERENCES lead_prospects(id) ON DELETE CASCADE,
  channel varchar(32) NOT NULL,
  status varchar(32) NOT NULL,
  provider_message_id varchar(191),
  approval_id integer,
  detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS lead_outreach_log_lead_idx ON lead_outreach_log (lead_id, created_at DESC);