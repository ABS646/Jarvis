-- Track subscription lifecycle and payment refunds; keep wallet balances non-negative.
ALTER TABLE billing_payments DROP CONSTRAINT IF EXISTS billing_payments_status_check;
--> statement-breakpoint
ALTER TABLE billing_payments ADD CONSTRAINT billing_payments_status_check
  CHECK (status IN ('pending', 'paid', 'failed', 'review_required', 'refund_pending', 'refunded'));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS billing_subscription_history (
  id bigserial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscription_code varchar(64),
  plan_key varchar(12) NOT NULL,
  event_type varchar(64) NOT NULL,
  status varchar(24) NOT NULL,
  amount_subunits integer,
  currency varchar(3),
  event_key varchar(191) NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS billing_subscription_history_user_created_idx
  ON billing_subscription_history(user_id, created_at DESC);

-- Rollback:
-- DROP INDEX IF EXISTS billing_subscription_history_user_created_idx;
-- DROP TABLE IF EXISTS billing_subscription_history;
-- ALTER TABLE billing_payments DROP CONSTRAINT IF EXISTS billing_payments_status_check;
-- ALTER TABLE billing_payments ADD CONSTRAINT billing_payments_status_check CHECK (status IN ('pending','paid','failed','review_required'));
