-- Store the customer-credit reservation and settlement alongside each provider usage row.
ALTER TABLE provider_usage
  ADD COLUMN IF NOT EXISTS reserved_credits integer NOT NULL DEFAULT 0
    CHECK (reserved_credits >= 0);
--> statement-breakpoint
ALTER TABLE provider_usage
  ADD COLUMN IF NOT EXISTS actual_credits integer NOT NULL DEFAULT 0
    CHECK (actual_credits >= 0);
--> statement-breakpoint
ALTER TABLE provider_usage
  ADD COLUMN IF NOT EXISTS billing_fx_rate numeric(12,2)
    CHECK (billing_fx_rate IS NULL OR billing_fx_rate BETWEEN 500 AND 5000);
--> statement-breakpoint
ALTER TABLE provider_usage
  ADD COLUMN IF NOT EXISTS billing_status varchar(24) NOT NULL DEFAULT 'not_applicable'
    CHECK (billing_status IN ('not_applicable', 'pending', 'reserved', 'settled', 'rejected', 'review_required'));

-- Rollback (manual; run only after disabling customer LLM credit settlement):
-- ALTER TABLE provider_usage DROP COLUMN IF EXISTS billing_status;
-- ALTER TABLE provider_usage DROP COLUMN IF EXISTS billing_fx_rate;
-- ALTER TABLE provider_usage DROP COLUMN IF EXISTS actual_credits;
-- ALTER TABLE provider_usage DROP COLUMN IF EXISTS reserved_credits;
