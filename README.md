# J.A.R.V.I.S AI Assistant Dashboard

React / Express / tRPC / Drizzle starter, adapted from the Sandbox web-db-user template.

- `pnpm dev`: development server; honors `PORT` (default 3000).
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` and `dist/public/`.
- `pnpm db:migrate`: apply checked-in migrations. `pnpm db:push`: generate and apply new schema changes.
- `pnpm check` / `pnpm test`: types and application tests.

Start with the Webdev skill's default-template guide. Platform login, storage, payments and service contracts live in its shared references; read the relevant capability before extending its helper.

`server/_core/publicConfig.ts` exposes only named public runtime values. Private keys stay server-side. The platform serves managed `/manus-storage/` assets; the application does not register a second proxy.

Platform configuration is readable and editable through `webdev.config`. Default settings are initial values, not enforced constraints. The agent may modify the files, commands and configuration or follow the flexible guide for another stack.

## Owner-only access

J.A.R.V.I.S uses Supabase Auth for email/password and Google sign-in; it does not use Manus sign-in. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for the browser, plus `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` for server-side token verification. Set `ADMIN_EMAIL` to the owner's exact account email. Protected tRPC procedures, including assistant chat, require a verified Supabase access token. Keep private values in the server environment; never put secrets in client code.

The assistant accepts bounded browser attachments up to 8 MB each, including images, PDFs, text and structured documents, audio, video, and recorded voice notes. The active message sends the file content to the multimodal reasoning adapter; browser chat history persists only the readable text and never stores the large data payload. External actions still require an authorized connection and explicit approval.

## Operating mode and safety

The server recognizes the following environment flags with safe defaults:

```env
OPERATING_MODE=compliant   # compliant | aggressive (aggressive adapters are not implemented)
WA_TRANSPORT=cloud         # cloud | baileys (only official cloud transport is supported)
SCRAPER_MODE=strict        # strict | broad (strict, permitted-source behavior only)
AUTO_SEND=false            # automatic external sending is not available
FOLLOWUP_MAX=3             # safe maximum; unsupported values resolve to 3
CONSENT_ENFORCE=true       # consent and opt-out protections remain enforced
PROXY_POOL=                # empty means direct requests
```

These values are parsed server-side for compatibility and diagnostics. Setting an aggressive value does not activate unofficial WhatsApp automation, proxy rotation or evasion, `robots.txt` bypassing, unauthorized scraping, consent bypass, or automatic outbound messaging. Those capabilities are intentionally not implemented. J.A.R.V.I.S uses approval-gated, authorized integrations and fails closed when a requested adapter is unavailable.

### Going aggressive

There is no supported aggressive mode in this release. Do not add unofficial messaging transports, scraping-evasion logic, credential collection, consent bypasses, or uncontrolled dispatch behind a feature flag. Safe expansion should use official provider APIs, permitted sources, enforced opt-outs, rate limits, audit records, and explicit operator approval.

## API Vault and provider credentials

The Settings → API Vault accepts per-user credentials for:

- `OPENAI_API_KEY`
- `APIFY_API_TOKEN`
- `N8N_API_KEY`
- `N8N_WEBHOOK_URL`

Values are encrypted with AES-256-GCM before they are stored in the database. The API returns only masked values. Set `CONNECTOR_ENCRYPTION_KEY` as a strong, private deployment secret before saving credentials; if it is missing, writes fail closed. Never commit API keys or encryption keys to this repository.

For the approval-gated n8n bridge, also set `N8N_WEBHOOK_SECRET` and `PUBLIC_APP_URL` as private server-side deployment variables. Jarvis queues the workflow only after approval, sends it from the scheduled worker with an HMAC signature, and accepts completion only from `/api/webhooks/n8n` with a valid signature. The n8n workflow should POST `{ idempotencyKey, status: "succeeded" | "failed", result?, error? }` to the supplied callback URL and sign the exact JSON body with the same secret using HMAC-SHA256 hex.

**Adapter status:** OpenAI credentials can currently be stored and removed, but the assistant still uses the application-managed model runtime. Apify actor execution is not yet implemented. The n8n bridge is implemented as an approval-gated, asynchronous webhook adapter; saving a URL or secret alone does not mean a workflow has completed.

GitHub and Vercel OAuth application credentials are separate server-side deployment secrets: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `VERCEL_CLIENT_ID`, `VERCEL_CLIENT_SECRET`, and `PUBLIC_APP_URL`. Only providers with a complete implemented OAuth and identity flow are reported as configured.


## J.A.R.V.I.S multi-brain gateway (preview)

The assistant supports an owner-only brain selector and routes one request to one selected model (it does not call all three brains for every message). Configure the following server-side Vercel Preview variables to activate the unified gateway:

- `AI_GATEWAY_API_KEY` — required; keep it server-side.
- `JARVIS_MODEL_ECONOMY` — defaults to `deepseek/deepseek-v4.1-flash-1017`.
- `JARVIS_MODEL_CODING` — defaults to `anthropic/claude-sonnet-5.5`.
- `JARVIS_MODEL_ORCHESTRATOR` — defaults to `openai/gpt-6.2-sol`.
- `JARVIS_MODEL_FALLBACKS` — optional comma-separated fallback model IDs; leave empty until cost and fallback behavior are approved.

Gemini is the Preview-first provider and currently supplies the Economy, Coding, and Orchestrator routes through the same configured Gemini model unless explicit model IDs are provided. The retired Manus AI provider is no longer part of model routing. Vercel AI Gateway is a secondary provider and may incur usage charges; do not enable paid traffic until the owner has reviewed pricing and configured a budget. Production must not receive Preview settings until separately approved.
