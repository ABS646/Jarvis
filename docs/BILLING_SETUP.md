# J.A.R.V.I.S billing and Apify setup

This change set does not deploy, merge, or run database migrations. Apply the SQL migrations to staging first and complete the account setup below before enabling customer checkout.

## Paystack account setup

Paystack is selected because it supports Nigerian NGN collections, international USD transactions for eligible Nigerian merchants, and recurring card subscriptions. Paystack documents NGN and USD for Nigeria; USD settlement requires a verified USD domiciliary account (currently Zenith) and international payments must be enabled for the merchant. Subscription plans are recurring and support cards in Nigeria.

Create these three monthly plans in the Paystack Dashboard, with the exact currency and subunit amount:

| Plan | Amount | Currency | Daily credits | Environment variable |
|---|---:|---|---:|---|
| Basic | 1,000,000 kobo | NGN | 1,300 | `PAYSTACK_BASIC_PLAN_CODE` |
| Pro | 2,000,000 kobo | NGN | 2,600 | `PAYSTACK_PRO_PLAN_CODE` |
| USD | 2,900 cents | USD | 3,900 | `PAYSTACK_USD_PLAN_CODE` |

The USD tier is **$29/month** with 3,900 daily credits. This places it above Pro while preserving the same increasing allowance structure. Top-up is a one-time ₦3,000 payment for 10,000 non-expiring purchased credits; it does not require a Paystack subscription plan.

Before USD checkout, enable international payments in Paystack Dashboard → Settings → Preferences. Add and verify a Zenith USD domiciliary account under Settings → Accounts → Add USD account if USD payouts are required. Paystack lists Nigeria as supporting NGN and USD; its current published Nigerian USD international-card fee is 3.9%. When creating plans, set interval to monthly and the exact currency. The server verifies each remote plan's code, amount, currency, and interval before creating checkout. Confirm a live USD recurring subscription on the merchant account before enabling live USD checkout.

### Vercel environment variables

Set these in the Vercel project for the relevant environment:

- `PAYSTACK_SECRET_KEY` — Paystack secret key.
- `PAYSTACK_WEBHOOK_SECRET` — Paystack signing secret for timestamped webhook verification.
- `PAYSTACK_BASIC_PLAN_CODE` — Basic monthly plan code.
- `PAYSTACK_PRO_PLAN_CODE` — Pro monthly plan code.
- `PAYSTACK_USD_PLAN_CODE` — USD monthly plan code.
- `CRON_SECRET` — random secret used to authenticate the scheduled worker.
- `BILLING_USD_NGN_RATE` — current NGN-per-USD rate used when converting provider usage into credits. Paid customer usage remains blocked if this is missing or outside the accepted range.
- `APIFY_GLOBAL_BUDGET_USD` — existing shared Apify lifetime cap. Defaults to 1.50 USD; this change does not increase or reset it.

Do not paste any secret into chat, source control, or logs.

### Paystack webhook

Configure this exact URL in the Paystack Dashboard:

`https://jarvis-abs-bbb7.vercel.app/api/webhooks/paystack`

Enable at least these events: `charge.success`, `charge.failed`, `subscription.create`, `subscription.not_renew`, `subscription.disable`, `invoice.payment_failed`, `invoice.payment_succeeded`, `invoice.update`, `refund.pending`, `refund.processing`, `refund.processed`, and `refund.failed`.

The endpoint verifies the raw-body signature. The browser redirect never grants credits. Verify the live webhook using a small test transaction after staging validation.

## Apify API Vault setup

Apify Lead Hunter now reads the current user's encrypted `APIFY_API_TOKEN` from J.A.R.V.I.S API Vault; it no longer uses a global Vercel token for customer discovery.

1. Sign in to the Apify account that will pay for the Actor runs.
2. Create a personal API token with permissions sufficient to read Actor metadata, start Actor runs, read run details, and read datasets.
3. In J.A.R.V.I.S, open Settings / Integrations / API Vault and save the token under `APIFY_API_TOKEN`. The token is stored encrypted per user.
4. Ensure `compass/crawler-google-places` exposes `PRICE_PER_DATASET_ITEM` pricing with a readable per-unit price. Unsupported or unpriced models are blocked.
5. Pro and above customers need their own Apify token. The configured platform owner retains the existing Apify entitlement and owner wallet exemption.

The run is bounded by the Actor's reported per-item price, the maximum item count, and the existing shared platform cap. The request uses Apify's `maxTotalChargeUsd` limit. Customer credits are reserved before the run, then settled from Apify's `usageTotalUsd`; the shared wallet helper refunds unused credits. If Apify does not report a final cost, the reservation is held for reconciliation rather than refunded speculatively. Ambiguous run submissions are not replayed automatically; the run ID is retained in `apify_usage_ledger`.

## Features deliberately blocked pending verified prices

The following calls are fail-closed and do not reach their provider until a verified price schedule and shared-wallet settlement are implemented: PDF OCR, audio transcription, image generation, Shotstack assembly, ElevenLabs narration, and generic n8n workflow dispatch. Gmail sends remain subject to the existing explicit approval flow; Gmail API sends do not have a per-send J.A.R.V.I.S provider charge.

## Migrations

Apply `drizzle-pg/0014_usd_billing_apify_idempotency.sql` and `drizzle-pg/0015_apify_run_reconciliation.sql` to staging only. Each file contains rollback SQL comments. Do not run these against production as part of this batch.
