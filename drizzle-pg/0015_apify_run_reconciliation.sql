-- Persist Apify run IDs when a provider call is interrupted so the owner can reconcile it.
ALTER TABLE apify_usage_ledger ADD COLUMN IF NOT EXISTS actor_run_id varchar(64);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS apify_usage_ledger_actor_run_idx ON apify_usage_ledger(actor_run_id) WHERE actor_run_id IS NOT NULL;

-- Rollback:
-- DROP INDEX IF EXISTS apify_usage_ledger_actor_run_idx;
-- ALTER TABLE apify_usage_ledger DROP COLUMN IF EXISTS actor_run_id;
