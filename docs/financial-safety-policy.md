# J.A.R.V.I.S Financial Safety and Profit Protection Policy

**Status:** Approved specification; LLM wallet reservation and settlement code is implemented behind the existing customer-wallet and provider-budget gates. Production activation still requires staging migration, reconciliation, integration tests and owner review.  
**Currency:** NGN (₦), with provider costs converted using a monitored USD/NGN rate.  
**Timezone:** Africa/Lagos.

## 1. Core pricing conversion

- Internal cost reference: **1 credit = ₦0.10 of provider cost**.
- Therefore, **₦1 of provider cost = 10 credits**.
- Never apply a second markup to a cost already converted using this rule.
- Provider cost is the actual or conservatively estimated amount billed by the provider, including input/output tokens, audio characters, image/video units, rendering, storage, and billable retries.
- Credit charges must be rounded up to whole credits.
- Subscription and top-up credit balances may share one customer-visible wallet, but the internal ledger must preserve grant type, expiry, reservations, consumption, refunds, and adjustments.

## 2. Provisional commercial settings

| Setting | Provisional value |
| --- | ---: |
| Basic | ₦10,000 / month |
| Pro | ₦20,000 / month |
| Basic daily grant | 1,300 credits |
| Pro daily grant | 2,600 credits |
| Top-up | 10,000 credits for ₦3,000 |
| Daily grant reset | Midnight, Africa/Lagos |
| Purchased top-up expiry | Does not expire daily |

These prices and allowances are not a guarantee of profitability. They remain provisional until the complete variable-cost model and real production usage are verified. Daily grants expire at the daily reset; purchased credits must not be erased by that reset. The wallet separates `daily_balance` (with `daily_expires_at`) from `purchased_balance`; the displayed wallet balance must always equal their sum. Usage consumes the daily bucket first, then the purchased bucket. Ordinary owner grants and top-ups are added to the non-expiring purchased bucket. Provider reservation refunds restore the original daily/purchased split when the daily expiry is still valid; any daily portion refunded after expiry is moved to the non-expiring purchased bucket. Expiration is recorded as a negative ledger transaction. Enforce a monthly plan-level cost/credit cap so a 31-day month cannot silently exceed the approved exposure.

## 3. Margin definition

Report usage gross margin as:

**(Net usage revenue − variable service costs) / net usage revenue**

Net usage revenue is revenue attributable to the consumed credits after payment-processing fees and applicable transaction taxes. Variable service costs include:
- AI model/API usage;
- billable retries and failed attempts charged by providers;
- narration, audio, image and video generation;
- video rendering/transcoding;
- storage and bandwidth directly attributable to usage.

Track fixed/plan hosting, baseline database, monitoring, support, salaries, marketing and other overhead separately. Also report contribution after allocated fixed costs; do not call usage gross margin net profit.

Target at least 50% usage gross margin after the listed variable costs and fees. Do not publish a price or enable a paid feature if the conservative cost estimate cannot meet the target. Any statutory tax treatment must be configured from confirmed advice/rules, not an arbitrary blended percentage.

## 4. Mandatory pre-call financial guard

> **No paid provider call runs unless its cost is known, credits are reserved and a spending cap allows it.**

Before any paid call:
1. Identify the provider, model/operation, current rate card and currency.
2. Estimate the maximum billable cost for the requested operation, including output limits and any provider-billable retry.
3. Convert the maximum cost to credits using exactly 10 credits per ₦1 and the stored, monitored exchange rate; round up. Do not add a second markup, contingency multiplier or cost-share divisor to this conversion.
4. Atomically reserve sufficient credits from the wallet and verify the user, plan, per-task limit, daily/monthly limit, owner budget and provider budget.
5. Submit the provider call only after all checks pass.
6. Settle the reservation against actual provider cost and release unused reserved credits.
7. On failure, refund unused credits; retain only costs actually billed by the provider. Make settlement idempotent to prevent double charges.

If cost cannot be determined before the call, block the call. Never make a speculative paid call and attempt to price it afterward.

## 5. Exchange-rate protection

- Use the verified provider billing rate and a monitored USD/NGN conversion source; record the rate and timestamp used for each reservation and settlement.
- Trigger an owner pricing and margin review when USD/NGN reaches **₦1,600 per US$1** or increases materially from the last approved rate.
- Recalculate all USD-denominated provider costs at the new rate before enabling further affected usage.
- Pause affected paid operations if the current conservative rate would reduce projected usage gross margin below 50%.
- The previously discussed ~₦1,890 threshold is a warning scenario, not a safe operating threshold.

## 6. Unpriced features remain disabled

Do not offer paid access until current provider pricing, maximum request cost, retry behavior, and credit conversion have been verified and tested:
- AI video footage/scene generation;
- image generation;
- music generation;
- web search/research services with billable search costs.

Narration and video rendering must be priced separately from source-footage generation. A render-only or narration-only estimate must never be represented as the full cost of AI video creation.

## 7. Required controls and reporting

- Per-user, per-task, per-day, per-month, per-provider and global spending caps.
- Owner alerts at configurable budget thresholds; hard stop at the cap.
- Per-provider usage ledger: model/operation, input/output units, provider cost, currency, FX rate, reserved credits, settled credits, retries, refunds and timestamps.
- Admin-only margin dashboard by plan, feature, provider and customer cohort.
- No negative wallet balances; atomic reservations; idempotent provider jobs and settlement.
- Price/rate-card changes must be versioned and auditable.
- Owner/admin accounts may have a separately authorized unlimited-credit entitlement, but their real provider costs must still be measured and included in owner spend caps and reporting.
- Never expose provider keys or internal provider-cost credentials to the browser.

## 8. Release gates

Before production activation:
1. Verify every enabled provider's current rate card and billing units.
2. Test the credit conversion, rounding, reservation, settlement, refund, and idempotency paths.
3. Test concurrent requests and insufficient-credit / exceeded-budget behavior.
4. Test midnight rollover in Africa/Lagos, including preservation of purchased top-ups.
5. Simulate 28-, 30-, and 31-day billing periods and FX changes.
6. Verify that unpriced operations fail closed.
7. Run a usage-based profitability simulation including payment fees, applicable taxes, variable costs and separately allocated hosting.
8. Obtain owner approval of final plan allowances and prices.

**No production billing or paid feature should be enabled solely because this document exists.** Customer subscription checkout, recurring daily credit grants and top-up payment provisioning are still separate unfinished product work; the LLM wallet debit must not be mistaken for a complete customer billing lifecycle. LLM wallet reservation and settlement code is now wired to the provider-usage ledger, but it remains unverified against staging until migration 0011 is applied and the concurrency, refund and reconciliation release gates above pass.
