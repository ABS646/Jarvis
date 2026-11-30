# J.A.R.V.I.S Manus API setup

J.A.R.V.I.S chat is implemented as a server-side Manus API v2 integration. The Manus API key is never sent to the browser and is not read from the dashboard API Vault. Chat creates one private Manus task per local chat, carries the J.A.R.V.I.S persona into the task, and uses an owner-bound signed token for later turns and polling. The app does not fall back to OpenAI, DeepSeek, or another provider.

Implementation reference: [Manus API v2 task creation](https://open.manus.ai/docs/v2/task.create), [follow-up messages](https://open.manus.ai/docs/v2/task.sendMessage), [message polling](https://open.manus.ai/docs/v2/task.listMessages), [task details](https://open.manus.ai/docs/v2/task.detail), and the [task lifecycle and confirmation rules](https://open.manus.ai/docs/v2/task-lifecycle).

Create or revoke API keys from [Manus Developers settings](https://manus.im/app/developers). Manus shows a newly created key only once; store it directly in Vercel's server-side Environment Variables and do not paste it into this chat or source code. See the official [API authentication guide](https://open.manus.ai/docs/v2/authentication).

## Vercel environment variables

Set the following in the Vercel project under **Settings → Environment Variables**, for the intended deployment environments:

| Variable | Required | Purpose |
| --- | --- | --- |
| `MANUS_API_KEY` | Yes | Secret server-side Manus API credential. Do not prefix with `VITE_`, expose it in a client variable, paste it into chat, or commit it. |
| `MANUS_API_URL` | No | Defaults to `https://api.manus.ai`. If supplied, the application accepts only this official HTTPS API origin. |
| `MANUS_TASK_TOKEN_SECRET` | Recommended | Independent random secret used to sign owner-bound chat tokens. If absent, the app uses `MANUS_JWT_SECRET`, then the Manus API key as a final fallback. |
| `MANUS_AGENT_PROJECT_ID` | No | Optional Manus Project ID for durable Project instructions; leave unset until a J.A.R.V.I.S Project is deliberately created. |
| `SUPABASE_URL` | Yes for Supabase auth | Supabase project URL used by the server to validate signed-in user access tokens. |
| `SUPABASE_PUBLISHABLE_KEY` | Yes for Supabase auth | Supabase publishable/anon key used only with the Auth user endpoint. |
| `VITE_SUPABASE_URL` | Yes for browser sign-in | Public Supabase URL consumed by the frontend login flow. |
| `VITE_SUPABASE_ANON_KEY` | Yes for browser sign-in | Public Supabase anon/publishable key. This is not a service-role secret. |
| `OWNER_OPEN_ID` | Yes for Manus chat | The UUID of the one Supabase Auth user permitted to spend the configured Manus account's credits. The backend fails closed when this is missing or does not match. |
| `DATABASE_URL` | Required for existing persisted dashboard features | MySQL connection string used by the current Drizzle-backed profile, workflow, integration, approval, and activity features. Chat can verify a Supabase identity without this database, but those other persisted features cannot be considered operational until the database is configured and migrations are applied. |

After changing Vercel environment variables, redeploy the Vercel project so the serverless function receives the values. Do not run database migrations against production until the target database and migration plan have been reviewed.

## Security and billing behavior

- The assistant API requires an authenticated Supabase token or an authenticated app session; anonymous requests are rejected.
- Access is restricted to the one `OWNER_OPEN_ID` account; other authenticated accounts cannot use the Manus API key through this app.
- Every chat task is private and has an empty connector list. The app never automatically confirms Manus action requests.
- Conversation tokens are signed, expire after 30 days, and are tied to the authenticated account. They are stored in that browser's chat history, not in a database table.
- Manus task creation consumes the configured Manus account's usage/credits. If Manus returns a no-credit response, the chat reports it and does not call a different AI provider.
- Existing localStorage chat transcripts stay in that browser. They are not migrated into Manus or Supabase.

## Account ownership check

Before setting `MANUS_API_KEY` in Vercel, make sure the API key belongs to the intended Manus account. A key from another person's account would charge that account's usage and make its tasks visible under that account. Keep the value in Vercel's secret input; never paste it into source files, an issue, or chat.
