-- J.A.R.V.I.S Paystack checkout, subscription and daily-credit ledger.
-- Safe to apply on staging first. No existing wallet rows are modified.

CREATE TABLE IF NOT EXISTS billing_payments (
  reference varchar(128) PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_key varchar(24) NOT NULL CHECK (product_key IN ('basic_monthly','pro_monthly','credit_topup')),
  amount_kobo integer NOT NULL CHECK (amount_kobo > 0),
  currency varchar(3) NOT NULL DEFAULT 'NGN' CHECK (currency = 'NGN'),
  status varchar(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','review_required')),
  authorization_url text,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS billing_payments_user_created_idx ON billing_payments(user_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS billing_subscriptions (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  plan_key varchar(12) NOT NULL CHECK (plan_key IN ('basic','pro')),
  plan_code varchar(64) NOT NULL,
  customer_code varchar(64),
  subscription_code varchar(64) UNIQUE,
  status varchar(24) NOT NULL DEFAULT 'active' CHECK (status IN ('pending_payment','active','past_due','non_renewing','disabled','cancelled')),
  last_daily_grant_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS billing_subscriptions_status_idx ON billing_subscriptions(status);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS billing_webhook_events (
  event_key varchar(191) PRIMARY KEY,
  event_type varchar(64) NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS billing_daily_grants (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  grant_date date NOT NULL,
  credits integer NOT NULL CHECK (credits > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT billing_daily_grants_user_date_unique UNIQUE(user_id, grant_date)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS billing_daily_grants_date_idx ON billing_daily_grants(grant_date);

--> statement-breakpoint
ALTER TABLE credit_wallets
  ADD COLUMN IF NOT EXISTS daily_balance integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS daily_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS purchased_balance integer NOT NULL DEFAULT 0;
--> statement-breakpoint
-- Preserve every pre-existing wallet credit as non-expiring purchased balance.
UPDATE credit_wallets SET purchased_balance = balance
WHERE purchased_balance = 0 AND balance > 0;

--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credit_wallets_daily_balance_nonnegative') THEN
    ALTER TABLE credit_wallets ADD CONSTRAINT credit_wallets_daily_balance_nonnegative CHECK (daily_balance >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credit_wallets_purchased_balance_nonnegative') THEN
    ALTER TABLE credit_wallets ADD CONSTRAINT credit_wallets_purchased_balance_nonnegative CHECK (purchased_balance >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credit_wallets_balance_matches_buckets') THEN
    ALTER TABLE credit_wallets ADD CONSTRAINT credit_wallets_balance_matches_buckets CHECK (balance = daily_balance + purchased_balance);
  END IF;
END $$;

--> statement-breakpoint
ALTER TABLE provider_usage
  ADD COLUMN IF NOT EXISTS reserved_daily_credits integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reserved_purchased_credits integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reserved_daily_expires_at timestamptz;
--> statement-breakpoint
-- Reservations created before bucket tracking are treated as purchased-credit reservations.
UPDATE provider_usage
SET reserved_purchased_credits = reserved_credits
WHERE reserved_credits > 0 AND reserved_daily_credits = 0 AND reserved_purchased_credits = 0;
