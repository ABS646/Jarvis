CREATE TABLE IF NOT EXISTS lead_prospects (
  id bigserial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_key varchar(120) NOT NULL,
  name varchar(255) NOT NULL,
  category varchar(120) NOT NULL DEFAULT 'Business',
  city varchar(120) NOT NULL,
  country varchar(80) NOT NULL,
  website text,
  phone varchar(80),
  email varchar(320),
  source_url text NOT NULL,
  score integer NOT NULL DEFAULT 0,
  status varchar(32) NOT NULL DEFAULT 'new',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lead_prospects_user_source_unique UNIQUE (user_id, source_key)
);
CREATE INDEX IF NOT EXISTS lead_prospects_user_status_idx ON lead_prospects (user_id, status);
CREATE INDEX IF NOT EXISTS lead_prospects_user_score_idx ON lead_prospects (user_id, score DESC);
