CREATE TABLE IF NOT EXISTS email_opt_outs (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email text NOT NULL,
  created_at timestamp DEFAULT now() NOT NULL,
  CONSTRAINT email_opt_outs_user_email_unique UNIQUE (user_id, email)
);
CREATE INDEX IF NOT EXISTS email_opt_outs_user_idx ON email_opt_outs (user_id);
