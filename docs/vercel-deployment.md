# Vercel deployment

J.A.R.V.I.S uses an Express API and a Vite React frontend. Vercel must build the React output and route `/api/*` requests to the serverless Express entrypoint at `api/index.ts`.

Required Vercel project settings are committed in `vercel.json`:

- Build command: `pnpm build`
- Output directory: `dist/public`
- API function: `api/index.ts`
- API rewrite: `/api/:path*` to `/api/index.ts`
- Frontend fallback: all non-API routes to `/index.html`

For the Vercel-hosted copy, configure the runtime variables in the Vercel project settings, including `PUBLIC_APP_URL` set to the production Vercel URL. GitHub OAuth must use that deployment's callback URL:

`https://YOUR-VERCEL-DOMAIN/api/connect/github/callback`

The managed Manus deployment remains separate and continues to use its own public origin and environment configuration.

## Server-only AI configuration

Set these in the Vercel project’s server environment, never as `VITE_` variables and never in the browser:

- `AI_GATEWAY_API_KEY` for the DeepSeek economy, Anthropic coding, and OpenAI orchestration model IDs.
- `JARVIS_MODEL_ECONOMY`, `JARVIS_MODEL_CODING`, and `JARVIS_MODEL_ORCHESTRATOR` to override the gateway defaults after checking the live model catalogue.
- `GEMINI_API_KEY` and optional `GEMINI_MODEL` for direct Gemini access.
- `MANUS_API_URL` and `MANUS_API_KEY` for the application-managed J.A.R.V.I.S brain.
- `OPENAI_API_KEY` and optional `OPENAI_MODEL` for direct OpenAI fallback.

The server selects one provider per request and returns only masked/configuration status to the dashboard. If no provider is configured, chat fails closed with an actionable error; a failed request remains retryable in the UI.
