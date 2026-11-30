import { SignJWT, jwtVerify } from "jose";
import { ENV } from "./env";

const DEFAULT_MANUS_API_URL = "https://api.manus.ai";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

export type ManusContentPart =
  | { type: "text"; text: string }
  | {
      type: "file" | "voice";
      file_data?: string;
      file_url?: string;
      filename?: string;
      mime_type?: string;
    };

export type AppChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high"; filename?: string } }
  | { type: "file_url"; file_url: { url: string; mime_type?: string; filename?: string } };

export type ManusMessage = {
  content: string | ManusContentPart[];
  connectors: string[];
};

type ManusTaskResponse = { task_id?: string };
type ManusMessagesResponse = {
  messages?: Array<{
    id?: string;
    type?: string;
    assistant_message?: { content?: string };
    error_message?: { content?: string };
    status_update?: {
      agent_status?: "running" | "stopped" | "waiting" | "error";
      status_detail?: {
        waiting_for_event_type?: string;
        waiting_description?: string;
      };
    };
  }>;
};
type ManusTaskDetailResponse = {
  task?: {
    status?: "running" | "stopped" | "waiting" | "error";
    has_running_background_jobs?: boolean;
  };
};

export class ManusApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = "ManusApiError";
  }
}

function getApiKey() {
  const key = ENV.manusApiKey.trim();
  if (!key) {
    throw new ManusApiError("MANUS_API_KEY is not configured.", 503, "missing_api_key");
  }
  return key;
}

function getApiBaseUrl() {
  const configured = ENV.manusApiUrl.trim() || DEFAULT_MANUS_API_URL;
  try {
    const url = new URL(configured);
    if (url.protocol !== "https:" || url.hostname !== "api.manus.ai" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
      throw new Error("invalid URL");
    }
    return url.origin;
  } catch {
    throw new ManusApiError("MANUS_API_URL must be the official HTTPS API origin.", 503, "invalid_api_url");
  }
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${getApiBaseUrl()}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        "x-manus-api-key": getApiKey(),
        ...init.headers,
      },
    });
    const payload = await response.json().catch(() => null) as
      | ({ ok?: boolean; error?: { code?: string; message?: string } } & T)
      | null;
    if (!response.ok || payload?.ok === false) {
      throw new ManusApiError(
        payload?.error?.message || "Manus API request failed.",
        response.status,
        payload?.error?.code || "manus_api_error",
      );
    }
    if (!payload) {
      throw new ManusApiError("Manus API returned an invalid response.", response.status, "invalid_response");
    }
    return payload;
  } catch (error) {
    if (error instanceof ManusApiError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new ManusApiError("Manus API request timed out.", 503, "timeout");
    }
    throw new ManusApiError("Could not reach the Manus API.", 503, "network_error");
  } finally {
    clearTimeout(timeout);
  }
}

function safeFilename(filename: string | undefined, mimeType: string) {
  const fallbackExtension = mimeType.split("/")[1]?.replace(/[^a-z0-9.+-]/gi, "") || "bin";
  const leaf = filename?.split(/[\\/]/).pop()?.trim().replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 120);
  return leaf || `attachment.${fallbackExtension}`;
}

function toManusFilePart(url: string, mimeType: string | undefined, filename: string | undefined): ManusContentPart {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ManusApiError("An attached file URL is invalid.", 400, "invalid_attachment");
  }
  const resolvedMimeType = (mimeType || parsed.pathname.match(/\.[a-z0-9]+$/i)?.[0] || "application/octet-stream").toLowerCase();
  const type = resolvedMimeType.startsWith("audio/") ? "voice" : "file";
  const name = safeFilename(filename, resolvedMimeType);
  if (parsed.protocol === "data:") {
    const match = url.match(/^data:([^;,]+)?;base64,([a-zA-Z0-9+/=\r\n]+)$/);
    if (!match) throw new ManusApiError("Attached files must use a base64 data URL.", 400, "invalid_attachment");
    const bytes = Buffer.byteLength(match[2], "base64");
    if (bytes > MAX_ATTACHMENT_BYTES) {
      throw new ManusApiError("Attached files exceed the 20 MB Manus limit.", 400, "attachment_too_large");
    }
    return { type, file_data: url, filename: name, mime_type: match[1] || resolvedMimeType };
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new ManusApiError("Attached files must use HTTPS or a base64 data URL.", 400, "invalid_attachment");
  }
  return { type, file_url: url, filename: name, mime_type: resolvedMimeType };
}

export function toManusContent(content: string | AppChatContentPart[]): string | ManusContentPart[] {
  if (typeof content === "string") return content;
  let textLength = 0;
  let attachmentCount = 0;
  const converted = content.map((part): ManusContentPart => {
    if (part.type === "text") {
      textLength += part.text.length;
      return part;
    }
    attachmentCount += 1;
    const file = part.type === "image_url"
      ? toManusFilePart(part.image_url.url, "image/*", part.image_url.filename)
      : toManusFilePart(part.file_url.url, part.file_url.mime_type, part.file_url.filename);
    return file;
  });
  if (textLength > 12_000) {
    throw new ManusApiError("The message is too long for the Manus chat limit.", 400, "message_too_long");
  }
  if (attachmentCount > 5) {
    throw new ManusApiError("Attach no more than five files per message.", 400, "too_many_attachments");
  }
  const totalBytes = converted.reduce((sum, part) => {
    if ((part.type !== "file" && part.type !== "voice") || !part.file_data) return sum;
    const match = part.file_data.match(/^data:[^;,]+;base64,([a-zA-Z0-9+/=\r\n]+)$/);
    return sum + (match ? Buffer.byteLength(match[1], "base64") : 0);
  }, 0);
  if (totalBytes > MAX_ATTACHMENT_BYTES) {
    throw new ManusApiError("Attached files exceed the 20 MB Manus limit.", 400, "attachment_too_large");
  }
  return converted;
}

export async function createManusChatTask(content: string | ManusContentPart[], title: string) {
  const message: ManusMessage = { content, connectors: [] };
  const response = await requestJson<ManusTaskResponse>("/v2/task.create", {
    method: "POST",
    body: JSON.stringify({
      message,
      title: title.slice(0, 120),
      locale: "en",
      interactive_mode: true,
      share_visibility: "private",
      agent_profile: "lite",
      ...(ENV.manusAgentProjectId ? { project_id: ENV.manusAgentProjectId } : {}),
    }),
  });
  if (!response.task_id) {
    throw new ManusApiError("Manus API did not return a task ID.", 502, "missing_task_id");
  }
  return response.task_id;
}

export async function sendManusChatMessage(taskId: string, content: string | ManusContentPart[]) {
  await requestJson<{ task_id?: string }>("/v2/task.sendMessage", {
    method: "POST",
    body: JSON.stringify({
      task_id: taskId,
      message: { content, connectors: [] },
    }),
  });
}

export type ManusChatStatus =
  | { status: "pending" }
  | { status: "complete"; message: string }
  | { status: "waiting"; kind: "question" | "approval" | "other"; message: string }
  | { status: "error"; message: string };

function messageText(content: unknown) {
  return typeof content === "string" ? content.trim() : "";
}

export async function pollManusChatTask(taskId: string): Promise<ManusChatStatus> {
  const params = new URLSearchParams({ task_id: taskId, order: "desc", limit: "50" });
  const [eventsResponse, detailResponse] = await Promise.all([
    requestJson<ManusMessagesResponse>(`/v2/task.listMessages?${params.toString()}`, {
      method: "GET",
      headers: {},
    }),
    requestJson<ManusTaskDetailResponse>(`/v2/task.detail?task_id=${encodeURIComponent(taskId)}`, {
      method: "GET",
      headers: {},
    }),
  ]);

  const events = eventsResponse.messages ?? [];
  const currentStatus = detailResponse.task?.status;
  const latestOutcome = events.find(event => event.type === "error_message" || event.type === "assistant_message");
  const latestError = latestOutcome?.type === "error_message" ? latestOutcome.error_message?.content : undefined;
  const latestAssistantMessage = latestOutcome?.type === "assistant_message" ? messageText(latestOutcome.assistant_message?.content) : "";

  if (currentStatus === "error" || latestError) {
    return { status: "error", message: latestError || "The Manus task failed before returning a response." };
  }

  if (currentStatus === "waiting") {
    const waitingEvent = events.find(event => event.type === "status_update" && event.status_update?.agent_status === "waiting");
    const waitingType = waitingEvent?.status_update?.status_detail?.waiting_for_event_type;
    const waitingDescription = waitingEvent?.status_update?.status_detail?.waiting_description;
    if (waitingType === "messageAskUser" || waitingType === "cascadeAskUser") {
      return { status: "waiting", kind: "question", message: latestAssistantMessage || waitingDescription || "I need a little more information to continue." };
    }
    if (waitingType && /Action$/.test(waitingType)) {
      return {
        status: "waiting",
        kind: "approval",
        message: waitingDescription
          ? `I’m waiting for an action confirmation: ${waitingDescription}. Nothing has been approved or executed. Use the Manus app to review it, or reply here to skip that action.`
          : "I’m waiting for an action confirmation. Nothing has been approved or executed. Use the Manus app to review it, or reply here to skip that action.",
      };
    }
    return {
      status: "waiting",
      kind: "other",
      message: waitingDescription
        ? `I’m waiting for ${waitingDescription}. Nothing has been approved or executed. Reply here if you want me to continue without that step.`
        : "I’m waiting for an action confirmation. Nothing has been approved or executed. Reply here if you want me to continue without that step.",
    };
  }

  if (
    currentStatus === "stopped" &&
    detailResponse.task?.has_running_background_jobs === false &&
    latestAssistantMessage
  ) {
    return { status: "complete", message: latestAssistantMessage };
  }

  return { status: "pending" };
}

function getTaskTokenSecret() {
  const secret = (ENV.manusTaskTokenSecret || ENV.cookieSecret || ENV.manusApiKey).trim();
  if (!secret) {
    throw new ManusApiError("MANUS_API_KEY is not configured.", 503, "missing_api_key");
  }
  return new TextEncoder().encode(secret);
}

export async function createManusConversationToken(taskId: string, ownerOpenId: string) {
  return new SignJWT({ taskId })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(ownerOpenId)
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(getTaskTokenSecret());
}

export async function verifyManusConversationToken(token: string, ownerOpenId: string) {
  const { payload } = await jwtVerify(token, getTaskTokenSecret(), { algorithms: ["HS256"] });
  if (payload.sub !== ownerOpenId || typeof payload.taskId !== "string" || !payload.taskId) {
    throw new Error("Conversation token is not valid for this account.");
  }
  return payload.taskId;
}

export function toManusPublicError(error: unknown) {
  if (!(error instanceof ManusApiError)) {
    return "The Manus AI service could not complete this request. Please try again later.";
  }
  const description = `${error.code} ${error.message}`.toLowerCase();
  if (error.status === 402 || /credit|balance|quota/.test(description)) {
    return "The Manus account has no usable API credits right now. No other AI provider was used.";
  }
  if (error.status === 401 || error.status === 403) {
    return "Manus rejected the server-side API key. Check the configured key and its account.";
  }
  if (error.status === 429) {
    return "Manus is rate-limiting requests. Wait briefly and try again.";
  }
  if (error.status === 503 || error.status >= 500) {
    return "The Manus API is temporarily unavailable. Please try again later.";
  }
  return error.status === 400
    ? error.message
    : "The Manus API rejected this request. Check the request settings and try again.";
}
