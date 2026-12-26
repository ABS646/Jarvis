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

export async function extractPublicPageMarkdown(rawUrl: string) {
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


export type PublicBrowserAction =
  | { type: "click"; selector: string }
  | { type: "fill"; selector: string; value: string }
  | { type: "press"; selector?: string; key: "Enter" | "Tab" | "Escape" | "ArrowDown" | "ArrowUp" }
  | { type: "wait"; milliseconds: number }
  | { type: "navigate"; url: string };

export async function runPublicBrowserActions(rawUrl: string, actions: PublicBrowserAction[]) {
  if (!ENV.cloudflareAccountId || !ENV.cloudflareApiToken) {
    throw new Error("Cloudflare Browser Run is not configured. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to the server environment.");
  }
  const url = validatePublicWebUrl(rawUrl);
  const safeActions = actions.map(action => action.type === "navigate"
    ? { ...action, url: validatePublicWebUrl(action.url) }
    : action);
  const config = JSON.stringify({ url, actions: safeActions });
  const configLiteral = JSON.stringify(config);
  const code = `async ({ page, browser }) => {
    const config = JSON.parse(${configLiteral});
    const blockedHost = host => {
      const value = String(host || "").toLowerCase();
      if (!value || value === "localhost" || value.endsWith(".localhost") || value.endsWith(".local") || value.endsWith(".internal")) return true;
      // Reject all IP literals, including private and public addresses.
      if (/^[0-9.]+$/.test(value) || value.includes(":")) return true;
      return false;
    };
    await page.route("**/*", async route => {
      try {
        const target = new URL(route.request().url());
        if ((target.protocol !== "https:" && target.protocol !== "http:") || blockedHost(target.hostname)) return route.abort();
        return route.continue();
      } catch { return route.abort(); }
    });
    const results = [];
    try {
      await page.goto(config.url, { waitUntil: "domcontentloaded", timeout: 12000 });
      for (const action of config.actions) {
        if (action.type === "navigate") {
          await page.goto(action.url, { waitUntil: "domcontentloaded", timeout: 12000 });
          results.push({ type: action.type, success: true, url: page.url() });
        } else if (action.type === "click") {
          await page.locator(action.selector).first().click({ timeout: 5000 });
          results.push({ type: action.type, success: true, selector: action.selector });
        } else if (action.type === "fill") {
          const field = page.locator(action.selector).first();
          const metadata = await field.evaluate(element => ({
            type: String(element.getAttribute("type") || "").toLowerCase(),
            name: String(element.getAttribute("name") || "").toLowerCase(),
            autocomplete: String(element.getAttribute("autocomplete") || "").toLowerCase(),
            label: String(element.getAttribute("aria-label") || element.getAttribute("placeholder") || "").toLowerCase()
          }));
          const sensitive = metadata.type === "password" || /password|passwd|passcode|credit.?card|card.?number|cvv|cvc|security.?code|bank.?account|routing.?number|one.?time.?code|otp|social.?security/.test([metadata.name, metadata.autocomplete, metadata.label].join(" "));
          if (sensitive) throw new Error("For safety, J.A.R.V.I.S will not enter passwords, payment details, verification codes, or sensitive identity information.");
          await field.fill(action.value, { timeout: 5000 });
          results.push({ type: action.type, success: true, selector: action.selector });
        } else if (action.type === "press") {
          if (action.selector) await page.locator(action.selector).first().press(action.key, { timeout: 5000 });
          else await page.keyboard.press(action.key);
          results.push({ type: action.type, success: true, key: action.key });
        } else if (action.type === "wait") {
          await page.waitForTimeout(action.milliseconds);
          results.push({ type: action.type, success: true });
        }
      }
      const finalUrl = page.url();
      const title = await page.title().catch(() => "");
      const text = await page.locator("body").innerText({ timeout: 4000 }).catch(() => "");
      return { url: finalUrl, title, text: String(text).slice(0, 8000), actions: results };
    } finally {
      await browser.close().catch(() => {});
    }
  }`;
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(ENV.cloudflareAccountId)}/browser-run/script?keep_alive=10000`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${ENV.cloudflareApiToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ code, library: "playwright", timeout: 20000 }),
    signal: AbortSignal.timeout(25000),
  });
  const browserMsHeader = response.headers.get("X-Browser-Ms-Used");
  const browserMsUsed = browserMsHeader && Number.isFinite(Number(browserMsHeader)) ? Number(browserMsHeader) : null;
  const payload = await response.json().catch(() => null) as { success?: boolean; result?: unknown; errors?: Array<{ message?: string }> } | null;
  if (!response.ok || payload?.success !== true || !payload.result || typeof payload.result !== "object") {
    const detail = payload?.errors?.map(error => error.message).filter(Boolean).join("; ");
    if (response.status === 429) throw new Error("Cloudflare's free browser allowance or session limit has been reached. Wait for the quota reset before retrying.");
    throw new Error(detail || `Cloudflare Browser Run interaction failed (HTTP ${response.status}).`);
  }
  return { ...(payload.result as Record<string, unknown>), browserMsUsed };
}
