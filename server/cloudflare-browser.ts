import { isIP } from "node:net";
import { ENV } from "./_core/env";

function validatePublicWebUrl(raw: string) {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("Enter a valid public website URL."); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only HTTP and HTTPS websites can be opened.");
  if (url.username || url.password) throw new Error("URLs containing embedded credentials are not allowed.");
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new Error("Private and local network addresses cannot be opened.");
  }
  // Browser Run only receives public hostnames; reject IP literals to reduce SSRF risk.
  if (isIP(hostname)) throw new Error("Use a public website hostname rather than an IP address.");
  return url.toString();
}

export async function extractPublicPageMarkdown(_rawUrl: string) {
  // Cloudflare Browser Run is usage-billed. Keep the agent browser tool fail-closed
  // until per-user wallet reservation and X-Browser-Ms-Used settlement are wired.
  throw new Error("Browser research is temporarily paused because its provider usage is not yet connected to the shared credit wallet. No browser run was submitted.");
  if (!ENV.cloudflareAccountId || !ENV.cloudflareApiToken) {
    throw new Error("Cloudflare Browser Run is not configured yet. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to the server environment.");
  }
  const url = validatePublicWebUrl(rawUrl);
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(ENV.cloudflareAccountId)}/browser-run/markdown`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ENV.cloudflareApiToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ url, gotoOptions: { waitUntil: "networkidle2" } }),
    signal: AbortSignal.timeout(30000),
  });
  const browserMsUsedHeader = response.headers.get("X-Browser-Ms-Used");
  const browserMsUsed = browserMsUsedHeader && /^\d+$/.test(browserMsUsedHeader) ? Number(browserMsUsedHeader) : null;
  const payload = await response.json().catch(() => null) as { success?: boolean; result?: unknown; errors?: Array<{ message?: string }> } | null;
  if (!response.ok || payload?.success !== true || typeof payload.result !== "string") {
    const detail = payload?.errors?.map(error => error.message).filter(Boolean).join("; ");
    if (response.status === 429) throw new Error("Cloudflare's free browser allowance or request limit has been reached. Browser research will be available again after the quota resets.");
    throw new Error(detail || `Cloudflare Browser Run failed (HTTP ${response.status}).`);
  }
  return {
    url,
    markdown: payload.result.slice(0, 14000),
    truncated: payload.result.length > 14000,
    browserMsUsed,
  };
}
