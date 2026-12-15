# Vercel deployment

J.A.R.V.I.S uses an Express API and a Vite React frontend. Vercel must build the React output and route `/api/*` requests to the serverless Express entrypoint at `api/index.ts`.

Required Vercel project settings are committed in `vercel.json`:

- Build command: `pnpm build`
- Output directory: `dist/public`
- API function: `api/index.ts`
- API rewrite: `/api/:path*` to `/api/index.ts`
- Frontend fallback: all non-API routes to `/index.html`

For the Vercel-hosted copy, configure the runtime variables in the Vercel project settings, including `PUBLIC_APP_URL` set to the production Vercel URL. The application database uses Supabase PostgreSQL through `DATABASE_URL`; Vercel runs `pnpm db:migrate` before the production build so the committed `drizzle-pg` migration creates or updates the application tables. Use the Supabase transaction pooler URI for serverless Vercel deployments. GitHub OAuth must use that deployment's callback URL:

`https://YOUR-VERCEL-DOMAIN/api/connect/github/callback`

The managed Manus deployment remains separate and continues to use its own public origin and environment configuration.

## Supabase authentication and account roles

Configure these values in the **Production** environment. The two `VITE_` values are embedded into the browser bundle; the two server values are required for the API to verify Supabase access tokens. Use the same Supabase project and matching publishable/anon key for all four values.

- `VITE_SUPABASE_URL` — the HTTPS Supabase project URL.
- `VITE_SUPABASE_ANON_KEY` — the matching public anon/publishable key.
- `SUPABASE_URL` — the same HTTPS project URL, server-only.
- `SUPABASE_PUBLISHABLE_KEY` — the matching public anon/publishable key, server-only.
- `ADMIN_EMAIL` — defaults to `imamudeenmuhammad646@gmail.com`; the matching Supabase account is promoted to `Administrator` on sign-in. All other accounts are created as ordinary `Operator` users.

Every user has an isolated database record keyed by their Supabase user ID. New users choose a preferred display name during signup and can change it later from the profile dialog; J.A.R.V.I.S uses that name instead of a global owner name.

After changing either `VITE_` value, trigger a new Production deployment because Vite embeds those values at build time. Never commit or paste keys into source code or chat.

### Enable Continue with Google

The Google button is implemented in the app, but Supabase must also have the provider enabled. In Supabase, open **Authentication → Providers → Google**, enable it, add the Google OAuth client ID and secret, and set the authorized callback URL shown by Supabase (typically `https://<project-ref>.supabase.co/auth/v1/callback`). In **Authentication → URL Configuration**, set the Site URL to the production J.A.R.V.I.S URL and add the production URL, plus any approved preview URL, to Redirect URLs. The deployed app reports a specific setup message if Google is still disabled.

## Server-only AI configuration

Set these in the Vercel project’s server environment, never as `VITE_` variables and never in the browser:

- `AI_GATEWAY_API_KEY` for the DeepSeek economy, Anthropic coding, and OpenAI orchestration model IDs.
- `JARVIS_MODEL_ECONOMY`, `JARVIS_MODEL_CODING`, and `JARVIS_MODEL_ORCHESTRATOR` to override the gateway defaults after checking the live model catalogue.
- `GEMINI_API_KEY` and optional `GEMINI_MODEL` for direct Gemini access.
- `MANUS_API_URL` and `MANUS_API_KEY` for the application-managed J.A.R.V.I.S brain.
- `OPENAI_API_KEY` and optional `OPENAI_MODEL` for direct OpenAI fallback.

The server selects one provider per request and returns only masked/configuration status to the dashboard. If no provider is configured, chat fails closed with an actionable error; a failed request remains retryable in the UI.
