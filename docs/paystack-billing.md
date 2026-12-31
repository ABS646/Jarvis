# Paystack billing activation

J.A.R.V.I.S uses Paystack for NGN subscriptions and credit top-ups. Checkout initialization and verification are server-side. The secret key is never returned to the browser.

## Product catalogue

- Basic: ₦10,000/month, 1,300 daily credits.
- Pro: ₦20,000/month, 2,600 daily credits.
- Top-up: ₦3,000 for 10,000 credits.

Paystack amounts are sent in kobo. The application trusts its server-side catalogue, not a client-supplied amount.

## Required environment variables

- `PAYSTACK_SECRET_KEY`: Paystack test key for staging; live key only after owner approval.
- `PAYSTACK_WEBHOOK_SECRET`: optional newer Paystack webhook signing secret (`whsec_...`). If not configured, legacy `X-Paystack-Signature` verification uses `PAYSTACK_SECRET_KEY`.
- `PAYSTACK_BASIC_PLAN_CODE`: Paystack monthly plan code configured for NGN 10,000.
- `PAYSTACK_PRO_PLAN_CODE`: Paystack monthly plan code configured for NGN 20,000.
- `PUBLIC_APP_URL`: public application origin used for the checkout callback.

Create the two monthly plans in the Paystack dashboard (or through the Paystack Plans API) and copy their plan codes into the environment. Configure the webhook URL as `https://<production-host>/api/webhooks/paystack`. Subscribe to `charge.success`, `subscription.create`, `subscription.not_renew`, `subscription.disable`, `invoice.update`, and `invoice.payment_failed`. The application also accepts `invoice.payment_succeeded` as a compatible event. The Billing page exposes Paystack’s hosted subscription-management link so customers can update their payment method or cancel renewal.

## Operational safeguards

- Checkout amount and product are fixed by the server.
- A payment is fulfilled only after Paystack transaction verification confirms success, exact amount, reference, and NGN currency.
- Top-ups use an idempotency key derived from the Paystack reference.
- Subscription daily grants use a unique user/date ledger and run in the Africa/Lagos timezone.
- Failed or disabled subscriptions stop future daily grants. A `subscription.not_renew` event preserves access and daily grants until Paystack sends `subscription.disable` at the end of the paid period.
- Webhook signatures are checked against the raw request body; timestamped signatures reject events outside a five-minute window.
- Never use a live secret in staging. Test the entire flow with Paystack test mode first.

## Rollback

The migration rollback is intentionally manual. First disable checkout/webhook activation and daily grants, export the four billing tables for audit, then run:

```sql
DROP TABLE IF EXISTS billing_daily_grants;
DROP TABLE IF EXISTS billing_webhook_events;
DROP TABLE IF EXISTS billing_subscriptions;
DROP TABLE IF EXISTS billing_payments;
ALTER TABLE provider_usage
  DROP COLUMN IF EXISTS reserved_daily_expires_at,
  DROP COLUMN IF EXISTS reserved_purchased_credits,
  DROP COLUMN IF EXISTS reserved_daily_credits;
ALTER TABLE credit_wallets
  DROP CONSTRAINT IF EXISTS credit_wallets_balance_matches_buckets,
  DROP CONSTRAINT IF EXISTS credit_wallets_purchased_balance_nonnegative,
  DROP CONSTRAINT IF EXISTS credit_wallets_daily_balance_nonnegative,
  DROP COLUMN IF EXISTS purchased_balance,
  DROP COLUMN IF EXISTS daily_expires_at,
  DROP COLUMN IF EXISTS daily_balance;
```

Do not drop these tables while payment history or credit grants are still needed for reconciliation.
