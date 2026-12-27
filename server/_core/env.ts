// Platform values are read at use time. See the Webdev service/authentication skills.
export const ENV = {
  get appId() { return process.env.JARVIS_APP_ID ?? process.env.MANUS_PROJECT_ID ?? ""; },
  get supabaseUrl() { const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? ""; return url.endsWith("/") ? url.slice(0, -1) : url; },
  get supabasePublishableKey() { return process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.VITE_SUPABASE_ANON_KEY ?? ""; },
  get adminEmail() { return process.env.ADMIN_EMAIL ?? "imamudeenmuhammad646@gmail.com"; },
  // Prefer the J.A.R.V.I.S name, but treat an empty value as unset so the legacy
  // secret remains usable without rotating it or invalidating existing sessions.
  get cookieSecret() {
    const jarvisSecret = process.env.JARVIS_SESSION_SECRET?.trim();
    if (jarvisSecret) return jarvisSecret;
    return process.env.MANUS_JWT_SECRET?.trim() ?? "";
  },
  get databaseUrl() { return process.env.DATABASE_URL ?? ""; },
  get oAuthServerUrl() { return process.env.MANUS_OAUTH_API_URL ?? ""; },
  // Preserve the legacy hint when supplied; otherwise roles remain application data.
  get ownerOpenId() { return process.env.OWNER_OPEN_ID ?? ""; },
  get isProduction() { return process.env.NODE_ENV === "production"; },
  get forgeApiUrl() { return process.env.MANUS_API_URL ?? ""; },
  get forgeApiKey() { return process.env.MANUS_API_KEY ?? ""; },
  get openAiApiKey() { return process.env.OPENAI_API_KEY ?? ""; },
  get aiGatewayApiKey() { return process.env.AI_GATEWAY_API_KEY ?? ""; },
  get openRouterApiKey() { return process.env.OPENROUTER_API_KEY ?? ""; },
  // Initial shared spend ceiling; the owner can change the persisted budget in the control centre.
  get jarvisProviderBudgetUsd() { const value = Number(process.env.JARVIS_PROVIDER_BUDGET_USD ?? 0); return Number.isFinite(value) ? Math.max(0, value) : 0; },
  get openRouterBaseUrl() { return (process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1").replace(/\/$/, ""); },
  get openAiBaseUrl() { return (process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, ""); },
  get openAiModel() { return process.env.OPENAI_MODEL ?? "gpt-4o-mini"; },
  get geminiApiKey() { return process.env.GEMINI_API_KEY ?? ""; },
  get geminiModel() { return process.env.GEMINI_MODEL ?? "gemini-4-hydrogen"; },
  get llmProvider() { return (process.env.LLM_PROVIDER ?? "").trim().toLowerCase(); },
  get jarvisEconomyModel() { return process.env.JARVIS_MODEL_ECONOMY ?? ""; },
  get jarvisCodingModel() { return process.env.JARVIS_MODEL_CODING ?? ""; },
  get jarvisOrchestratorModel() { return process.env.JARVIS_MODEL_ORCHESTRATOR ?? ""; },
  // Multi-provider fallback lists are intentionally disabled to prevent surprise spend.
  get jarvisFallbackModels() { return []; },
  get publicAppUrl() { return process.env.PUBLIC_APP_URL ?? ""; },
  // Cloudflare Browser Run credentials; unset means browser tools stay disabled.
  get cloudflareAccountId() { return process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? ""; },
  get cloudflareApiToken() { return process.env.CLOUDFLARE_API_TOKEN?.trim() ?? ""; },
  get n8nWebhookSecret() { return process.env.N8N_WEBHOOK_SECRET ?? ""; },
  get connectorEncryptionKey() { return process.env.CONNECTOR_ENCRYPTION_KEY ?? ""; },
  get githubClientId() { return process.env.GITHUB_CLIENT_ID ?? ""; },
  get githubClientSecret() { return process.env.GITHUB_CLIENT_SECRET ?? ""; },
  get vercelClientId() { return process.env.VERCEL_CLIENT_ID ?? ""; },
  get vercelClientSecret() { return process.env.VERCEL_CLIENT_SECRET ?? ""; },
  get gmailClientId() { return process.env.GMAIL_CLIENT_ID ?? ""; },
  get gmailClientSecret() { return process.env.GMAIL_CLIENT_SECRET ?? ""; },
  get instagramClientId() { return process.env.INSTAGRAM_CLIENT_ID ?? ""; },
  get instagramClientSecret() { return process.env.INSTAGRAM_CLIENT_SECRET ?? ""; },
  get tiktokClientKey() { return process.env.TIKTOK_CLIENT_KEY ?? ""; },
  get tiktokClientSecret() { return process.env.TIKTOK_CLIENT_SECRET ?? ""; },
  // Compatibility flags are intentionally safe by default. Unsupported unsafe adapters
  // remain unavailable even if an aggressive value is supplied at runtime.
  get operatingMode() { return process.env.OPERATING_MODE === "aggressive" ? "aggressive" : "compliant"; },
  get waTransport() { return process.env.WA_TRANSPORT === "baileys" ? "baileys" : "cloud"; },
  get scraperMode() { return process.env.SCRAPER_MODE === "broad" ? "broad" : "strict"; },
  get autoSend() { return process.env.AUTO_SEND === "true"; },
  get followupMax() { return process.env.FOLLOWUP_MAX === "6" ? 6 : 3; },
  get consentEnforce() { return process.env.CONSENT_ENFORCE !== "false"; },
  get proxyPool() { return process.env.PROXY_POOL ?? ""; },
};
