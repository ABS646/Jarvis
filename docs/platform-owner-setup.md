# J.A.R.V.I.S. platform owner setup

This guide covers the external configuration required before customer integrations can be tested.

## Owner account

Set `ADMIN_EMAIL` in Vercel to the exact email address used by the platform owner's Supabase account. The backend grants the admin role only when the authenticated email matches this value. Keep this variable private and do not expose it through any `VITE_` variable.

The owner account is exempt from customer credit balances. Customer credit grants are recorded in the database ledger.

## Required server environment

Configure these in Vercel as encrypted server-side variables. Use Preview first; do not copy unverified values into Production.

- `DATABASE_URL` — PostgreSQL connection string for the environment.
- `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` — Supabase server-side auth verification.
- `ADMIN_EMAIL` — the owner account's exact Supabase email.
- `PUBLIC_APP_URL` — canonical app origin, e.g. `https://jarvis-liart-kappa.vercel.app`.
- `CONNECTOR_ENCRYPTION_KEY` — a high-entropy random secret used to encrypt user OAuth tokens at rest.
- `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` — GitHub OAuth app credentials.
- `VERCEL_CLIENT_ID` and `VERCEL_CLIENT_SECRET` — Vercel OAuth app credentials.
- `GMAIL_CLIENT_ID` and `GMAIL_CLIENT_SECRET` — Google OAuth web-client credentials.

Never paste any secret into a chat or commit it to GitHub. Add secrets directly in Vercel's Environment Variables screen.

## OAuth callback URLs

Register these exact callback URLs in the corresponding OAuth applications:

- GitHub: `https://jarvis-liart-kappa.vercel.app/api/connect/github/callback`
- Vercel: `https://jarvis-liart-kappa.vercel.app/api/connect/vercel/callback`
- Google: `https://jarvis-liart-kappa.vercel.app/api/connect/gmail/callback`

For Google, enable the Gmail API and configure the OAuth consent screen. Gmail scopes include read-only access, draft composition, and sending; Google's verification/testing requirements may apply. Do not add real customers as testers until the OAuth consent screen is configured and reviewed.

## Current implementation boundaries

- GitHub and Vercel OAuth adapters were already present in the app; callback state binding has been corrected for Supabase browser sessions.
- Gmail OAuth authorization, token exchange, and identity lookup have been added. Gmail message search, reading, drafting, and sending tools still need implementation and tests.
- Customer credit wallets and an audit ledger exist in the application schema. Usage-based deductions and payment/top-up flows are not enabled yet. Database migrations are intentionally not run during Vercel builds; apply reviewed PostgreSQL migrations separately in the database before enabling features that depend on new tables.
- Chat histories are still browser-local and need server-side per-user persistence before this can be treated as a full cross-device workspace.
- The owner page currently provides account overview and customer credit grants. Account suspension, billing controls, provider configuration UI, and broader operations controls remain to be built.
- Agent planning and tool execution are not yet complete. Connected services must only be invoked through scoped, permission-checked adapters with approval gates for external side effects.


## Credit and video pricing policy (initial, not yet live billing)

The server-side pricing policy is in `server/billing-policy.ts`. It provides estimates for supported video models using provider USD-per-second rates, a configurable NGN/USD planning rate, a 20% cost contingency, and a 30% AI-cost allocation target. The protected `video.estimate` endpoint returns an estimate and explicitly reports `liveGenerationEnabled: false`.

Current launch model proposed for review:
- Free welcome allocation: 1,000 credits once per account.
- Daily free allowance: 100 credits, capped at 1,000 per calendar month.
- Monthly membership: NGN 10,000 with 10,000 monthly credits.
- Annual membership: NGN 100,000, with the allowance released monthly.
- Additional credit top-ups: NGN 5,000 / 10,000 / 25,000 packages.
- Balanced video access: limited included access; premium generation uses additional credits and must show an estimate before execution.
- Regional prices and currencies must be resolved from verified billing country and the selected payment provider, not IP address alone.

Important: these are policy decisions and estimates, not an active payment system. Subscription checkout, payment webhooks, currency-aware wallets, daily reward issuance, automatic monthly renewals, usage deductions, and video rendering are not enabled by this change. Do not advertise paid plans or deduct credits until those flows are implemented, tested, and payment-provider credentials are configured. Refresh provider prices and FX rates before enabling live billing.


## No-cost Video Studio

- The initial Video Studio storyboard is generated locally in the browser and does not call a paid LLM or video-generation API.
- The browser renderer records motion graphics from a canvas to WebM using the browser's MediaRecorder support. No GPU rental, external video API, or server-side rendering bill is required for this draft workflow.
- This is a motion-graphics renderer, not photorealistic AI footage generation. External AI video providers remain optional future adapters and must show cost estimates before use.
- Vercel's build command runs `pnpm build` only. Database migrations must be reviewed and applied separately; never use an application build as an implicit database migration step.
