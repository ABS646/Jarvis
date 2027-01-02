-- Extend Paystack checkout to the USD monthly plan and make Apify run retries idempotent.
-- Existing NGN payments and subscriptions remain unchanged.
ALTER TABLE billing_payments DROP CONSTRAINT IF EXISTS billing_payments_product_key_check;
--> statement-breakpoint
ALTER TABLE billing_payments ADD CONSTRAINT billing_payments_product_key_check
  CHECK (product_key IN ('basic_monthly', 'pro_monthly', 'usd_monthly', 'credit_topup'));
--> statement-breakpoint
ALTER TABLE billing_payments DROP CONSTRAINT IF EXISTS billing_payments_currency_check;
--> statement-breakpoint
ALTER TABLE billing_payments ADD CONSTRAINT billing_payments_currency_check
  CHECK (currency IN ('NGN', 'USD'));
--> statement-breakpoint
ALTER TABLE billing_subscriptions DROP CONSTRAINT IF EXISTS billing_subscriptions_plan_key_check;
--> statement-breakpoint
ALTER TABLE billing_subscriptions ADD CONSTRAINT billing_subscriptions_plan_key_check
  CHECK (plan_key IN ('basic', 'pro', 'usd'));
--> statement-breakpoint
ALTER TABLE apify_usage_ledger ADD COLUMN IF NOT EXISTS idempotency_key varchar(191);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS apify_usage_ledger_idempotency_unique
  ON apify_usage_ledger (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Rollback:
-- DROP INDEX IF EXISTS apify_usage_ledger_idempotency_unique;
-- ALTER TABLE apify_usage_ledger DROP COLUMN IF EXISTS idempotency_key;
-- ALTER TABLE billing_subscriptions DROP CONSTRAINT IF EXISTS billing_subscriptions_plan_key_check;
-- ALTER TABLE billing_subscriptions ADD CONSTRAINT billing_subscriptions_plan_key_check CHECK (plan_key IN ('basic', 'pro'));
-- ALTER TABLE billing_payments DROP CONSTRAINT IF EXISTS billing_payments_currency_check;
-- ALTER TABLE billing_payments ADD CONSTRAINT billing_payments_currency_check CHECK (currency = 'NGN');
-- ALTER TABLE billing_payments DROP CONSTRAINT IF EXISTS billing_payments_product_key_check;
-- ALTER TABLE billing_payments ADD CONSTRAINT billing_payments_product_key_check CHECK (product_key IN ('basic_monthly', 'pro_monthly', 'credit_topup'));
