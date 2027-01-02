ALTER TABLE lead_outreach_log
  ADD COLUMN IF NOT EXISTS thread_id varchar(191);

CREATE INDEX IF NOT EXISTS lead_outreach_log_user_thread_idx
  ON lead_outreach_log (user_id, thread_id)
  WHERE thread_id IS NOT NULL;

-- Existing sent rows have no trustworthy thread identifier; they are deliberately
-- excluded from automated reply processing until the owner sends a new tracked email.
