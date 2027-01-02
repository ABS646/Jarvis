import { ENV } from "./_core/env";

export type GmailConnection = {
  id: number;
  userId: number;
  encryptedAccessToken: string | null;
  encryptedRefreshToken: string | null;
  expiresAt: Date | null;
};

export type GmailMessage = {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  body: string;
  labelIds: string[];
  messageId: string;
  references: string;
  autoSubmitted: string;
  listId: string;
  listUnsubscribe: string;
  precedence: string;
};

type TokenSet = { accessToken: string; refreshToken?: string; expiresAt?: Date };

function decodeBase64Url(value: string): string {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf8");
}

function headerValue(headers: Array<{ name?: string; value?: string }>, name: string): string {
  return headers.find(item => item.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
}

function collectPart(payload: any, wanted: string): string {
  if (!payload) return "";
  const mime = String(payload.mimeType ?? "").toLowerCase();
  if (mime === wanted && payload.body?.data) return decodeBase64Url(payload.body.data);
  const children = Array.isArray(payload.parts) ? payload.parts : [];
  return children.map((part: any) => collectPart(part, wanted)).filter(Boolean).join("\n");
}

// Many customer emails are HTML only, so fall back to the HTML body as plain text.
function collectText(payload: any): string {
  const plain = collectPart(payload, "text/plain");
  if (plain) return plain.slice(0, 16000);
  return collectPart(payload, "text/html")
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<(br|\/p|\/div|\/tr|\/li)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/\n\s*\n\s*/g, "\n\n")
    .trim()
    .slice(0, 16000);
}

// Arabic and other non-English subjects must be MIME encoded or they arrive garbled.
export function encodeSubject(subject: string): string {
  if (/^[\x20-\x7e]*$/.test(subject)) return subject;
  const chunks: string[] = [""];
  for (const char of subject) {
    if (Buffer.byteLength(chunks[chunks.length - 1] + char, "utf8") > 42) chunks.push("");
    chunks[chunks.length - 1] += char;
  }
  return chunks.map(chunk => `=?UTF-8?B?${Buffer.from(chunk, "utf8").toString("base64")}?=`).join("\r\n ");
}

async function gmailRequest<T>(accessToken: string, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
    signal: init.signal ?? AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    throw new Error(`Gmail API returned HTTP ${response.status}: ${errorText.slice(0, 300)}`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function refreshGmailAccessToken(refreshToken: string): Promise<TokenSet> {
  if (!ENV.gmailClientId || !ENV.gmailClientSecret) throw new Error("Gmail OAuth client credentials are not configured.");
  const body = new URLSearchParams({
    client_id: ENV.gmailClientId,
    client_secret: ENV.gmailClientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body,
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json() as { access_token?: string; expires_in?: number; error?: string };
  if (!response.ok || !data.access_token) throw new Error(data.error || "Gmail access token refresh failed.");
  return { accessToken: data.access_token, expiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000) : undefined };
}

export async function listGmailMessages(accessToken: string, query = "in:inbox", maxResults = 20) {
  return gmailRequest<{ messages?: Array<{ id: string; threadId: string }>; nextPageToken?: string; resultSizeEstimate?: number }>(
    accessToken,
    `messages?maxResults=${Math.min(Math.max(maxResults, 1), 50)}&q=${encodeURIComponent(query)}`
  );
}

export async function getGmailMessage(accessToken: string, id: string): Promise<GmailMessage> {
  const message = await gmailRequest<any>(accessToken, `messages/${encodeURIComponent(id)}?format=full`);
  const headers = message.payload?.headers ?? [];
  return {
    id: String(message.id ?? id),
    threadId: String(message.threadId ?? ""),
    from: headerValue(headers, "From"),
    to: headerValue(headers, "To"),
    subject: headerValue(headers, "Subject"),
    date: headerValue(headers, "Date"),
    snippet: String(message.snippet ?? ""),
    body: collectText(message.payload),
    labelIds: Array.isArray(message.labelIds) ? message.labelIds : [],
    messageId: headerValue(headers, "Message-ID"),
    references: headerValue(headers, "References"),
    autoSubmitted: headerValue(headers, "Auto-Submitted"),
    listId: headerValue(headers, "List-Id"),
    listUnsubscribe: headerValue(headers, "List-Unsubscribe"),
    precedence: headerValue(headers, "Precedence"),
  };
}

export async function sendGmailReply(accessToken: string, input: {
  to: string;
  subject: string;
  body: string;
  threadId: string;
  inReplyTo?: string;
  references?: string;
}) {
  if (!input.to || /[\r\n]/.test(input.to)) throw new Error("Invalid Gmail recipient.");
  if (!input.subject || /[\r\n]/.test(input.subject)) throw new Error("Invalid Gmail subject.");
  const headers = [
    `To: ${input.to}`,
    `Subject: ${encodeSubject(input.subject.startsWith("Re:") ? input.subject : `Re: ${input.subject}`)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    ...(input.inReplyTo ? [`In-Reply-To: ${input.inReplyTo}`] : []),
    ...(input.references ? [`References: ${input.references}`] : []),
  ];
  const raw = Buffer.from(`${headers.join("\r\n")}\r\n\r\n${input.body}`, "utf8").toString("base64url");
  return gmailRequest<{ id: string; threadId: string; labelIds?: string[] }>(accessToken, "messages/send", {
    method: "POST",
    body: JSON.stringify({ raw, threadId: input.threadId }),
  });
}

export async function getGmailThread(accessToken: string, threadId: string) {
  return gmailRequest<{ messages?: Array<{ id: string; threadId: string; labelIds?: string[]; internalDate?: string; payload?: any }> }>(
    accessToken, `threads/${encodeURIComponent(threadId)}?format=full`
  );
}

export async function markGmailMessageRead(accessToken: string, id: string) {
  return gmailRequest<{ id: string; labelIds?: string[] }>(accessToken, `messages/${encodeURIComponent(id)}/modify`, {
    method: "POST",
    body: JSON.stringify({ removeLabelIds: ["UNREAD"] }),
  });
}


export async function createGmailDraft(accessToken: string, input: { to: string; subject: string; body: string }) {
  if (!input.to || /[\r\n]/.test(input.to) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.to)) {
    throw new Error("Invalid Gmail recipient.");
  }
  if (!input.subject || /[\r\n]/.test(input.subject)) throw new Error("Invalid Gmail subject.");
  const headers = [
    `To: ${input.to}`,
    `Subject: ${encodeSubject(input.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
  ];
  const raw = Buffer.from(`${headers.join("\r\n")}\r\n\r\n${input.body}`, "utf8").toString("base64url");
  return gmailRequest<{ id: string; message?: { id?: string; threadId?: string } }>(accessToken, "drafts", {
    method: "POST",
    body: JSON.stringify({ message: { raw } }),
  });
}

export async function sendGmailMessage(accessToken: string, input: { to: string; subject: string; body: string }) {
  if (!input.to || /[\r\n]/.test(input.to) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.to)) {
    throw new Error("Invalid Gmail recipient.");
  }
  if (!input.subject || /[\r\n]/.test(input.subject)) throw new Error("Invalid Gmail subject.");
  const headers = [
    `To: ${input.to}`,
    `Subject: ${encodeSubject(input.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
  ];
  const raw = Buffer.from(`${headers.join("\r\n")}\r\n\r\n${input.body}`, "utf8").toString("base64url");
  return gmailRequest<{ id: string; threadId: string; labelIds?: string[] }>(accessToken, "messages/send", {
    method: "POST",
    body: JSON.stringify({ raw }),
  });
}
