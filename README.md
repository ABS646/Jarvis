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

J.A.R.V.I.S uses Supabase Auth for email/password and Google sign-in. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for the browser, plus `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` for server-side token verification. Set `ADMIN_EMAIL` only for the owner-only brain diagnostics and task tools. All protected tRPC procedures fail closed without a verified Supabase session; keep private values in the server environment or project secret store.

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

**Adapter status:** API Vault values are encrypted and masked, but deployment-level AI provider keys remain server-only. Apify actor execution is not yet implemented. The n8n bridge is implemented as an approval-gated, asynchronous webhook adapter; saving a URL or secret alone does not mean a workflow has completed.

GitHub and Vercel OAuth application credentials are separate server-side deployment secrets: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `VERCEL_CLIENT_ID`, `VERCEL_CLIENT_SECRET`, and `PUBLIC_APP_URL`. Only providers with a complete implemented OAuth and identity flow are reported as configured.

## J.A.R.V.I.S multi-brain routing

Chat is server-side and fails closed when no provider is configured. The supported provider order is an explicit `LLM_PROVIDER` override, then the unified gateway, Gemini, the managed J.A.R.V.I.S runtime, and finally direct OpenAI. The browser never receives any provider key.

For the requested brains, configure these private Vercel server variables:

- `AI_GATEWAY_API_KEY` — enables gateway routing for provider model IDs.
- `JARVIS_MODEL_ECONOMY` — economy/default brain; use a DeepSeek model ID such as `deepseek/deepseek-v4.1-flash-1017`.
- `JARVIS_MODEL_CODING` — coding brain; use an Anthropic model ID such as `anthropic/claude-sonnet-5.5`.
- `JARVIS_MODEL_ORCHESTRATOR` — planning/orchestration brain; use an OpenAI model ID such as `openai/gpt-6.2-sol`.
- `JARVIS_MODEL_FALLBACKS` — optional comma-separated gateway fallback model IDs, only after reviewing budget and provider availability.

`GEMINI_API_KEY` and optional `GEMINI_MODEL` enable the direct Gemini adapter. `MANUS_API_URL` plus `MANUS_API_KEY` preserve the application-managed J.A.R.V.I.S brain, and `OPENAI_API_KEY` remains an optional direct OpenAI fallback. The assistant automatically classifies ordinary, coding, and complex planning prompts; it calls one selected brain per request rather than broadcasting a prompt to every provider.

Model IDs must be confirmed against the active gateway catalogue. A configured key alone is not proof that a model is accessible; the dashboard reports provider configuration and chat failures remain retryable without discarding the user message.
