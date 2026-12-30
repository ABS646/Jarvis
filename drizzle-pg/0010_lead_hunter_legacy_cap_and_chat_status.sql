-- Clamp queued/in-flight legacy Lead Hunter jobs to the current hard maximum.
-- Preserve prior values in backup keys so this data change can be rolled back.
WITH parsed AS (
  SELECT id, payload::jsonb AS data
  FROM background_jobs
  WHERE kind = 'lead_hunter_campaign'
    AND status IN ('queued', 'running')
    AND payload::jsonb ? 'remaining'
), bounded AS (
  SELECT
    id,
    data,
    LEAST(100, GREATEST(0,
      CASE WHEN (data->>'totalSaved') ~ '^[0-9]+$'
        THEN (data->>'totalSaved')::integer ELSE 0 END
    )) AS saved,
    GREATEST(0,
      CASE WHEN (data->>'remaining') ~ '^[0-9]+$'
        THEN (data->>'remaining')::integer ELSE 0 END
    ) AS remaining
  FROM parsed
)
UPDATE background_jobs AS jobs
SET payload = jsonb_set(
  jsonb_set(
    jsonb_set(
      jsonb_set(bounded.data,
        '{legacyTotalSaved}', COALESCE(bounded.data->'legacyTotalSaved', bounded.data->'totalSaved', '0'::jsonb), true),
      '{legacyRemaining}', COALESCE(bounded.data->'legacyRemaining', bounded.data->'remaining', '0'::jsonb), true),
    '{totalSaved}', to_jsonb(bounded.saved), true),
  '{remaining}', to_jsonb(LEAST(bounded.remaining, 100 - bounded.saved)), true
)::text
FROM bounded
WHERE jobs.id = bounded.id;
--> statement-breakpoint

-- Prevent any future wallet write from producing a negative customer balance.
-- Fail the migration rather than silently modifying an existing negative balance.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM credit_wallets WHERE balance < 0) THEN
    RAISE EXCEPTION 'Negative credit wallet balances exist; reconcile them before applying migration 0010.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'credit_wallets_balance_nonnegative'
      AND conrelid = 'credit_wallets'::regclass
  ) THEN
    ALTER TABLE credit_wallets
      ADD CONSTRAINT credit_wallets_balance_nonnegative CHECK (balance >= 0);
  END IF;
END $$;

-- ROLLBACK (manual only; do not run as part of the forward migration):
-- UPDATE background_jobs
-- SET payload = jsonb_set(
--   jsonb_set(payload::jsonb, '{totalSaved}', payload::jsonb->'legacyTotalSaved', true),
--   '{remaining}', payload::jsonb->'legacyRemaining', true
-- )::text
-- WHERE kind = 'lead_hunter_campaign'
--   AND payload::jsonb ? 'legacyRemaining'
--   AND payload::jsonb ? 'legacyTotalSaved';
--
-- UPDATE background_jobs
-- SET payload = (payload::jsonb - 'legacyTotalSaved' - 'legacyRemaining')::text
-- WHERE kind = 'lead_hunter_campaign'
--   AND payload::jsonb ? 'legacyRemaining';
--
-- ALTER TABLE credit_wallets DROP CONSTRAINT IF EXISTS credit_wallets_balance_nonnegative;
