import { ENV } from "./_core/env";

const STORAGE_BUCKET = "jarvis-media";
const MAX_FILE_SIZE = 2.5 * 1024 * 1024;
const ALLOWED_CONTENT_TYPES = [
  "image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf",
  "audio/webm", "audio/ogg", "audio/mpeg", "audio/mp4", "audio/wav",
  "video/mp4", "video/webm", "video/quicktime",
];

function getSupabaseStorageConfig() {
  const supabaseUrl = ENV.supabaseUrl;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Private upload storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel Production.");
  }
  return { supabaseUrl: supabaseUrl.replace(/\/$/, ""), serviceRoleKey };
}

function storageHeaders(serviceRoleKey: string) {
  return {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    "Content-Type": "application/json",
  };
}

async function responseText(response: Response) {
  return response.text().catch(() => response.statusText || "");
}

function isBucketAlreadyPresent(status: number, body: string) {
  if (status === 409) return true;
  let parsed: Record<string, unknown> = {};
  try { parsed = JSON.parse(body) as Record<string, unknown>; } catch { /* Supabase may return plain text. */ }
  const statusCode = String(parsed.statusCode ?? "");
  const code = String(parsed.code ?? parsed.error ?? "");
  if (statusCode === "409" || code === "409") return true;
  const message = [body, code, String(parsed.message ?? "")].join(" ");
  return /already.?exists|duplicate|bucketalreadyexists/i.test(message);
}

export async function ensurePrivateBucket(supabaseUrl: string, serviceRoleKey: string) {
  const headers = storageHeaders(serviceRoleKey);
  const create = await fetch(`${supabaseUrl}/storage/v1/bucket`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      id: STORAGE_BUCKET,
      name: STORAGE_BUCKET,
      public: false,
      file_size_limit: MAX_FILE_SIZE,
      allowed_mime_types: ALLOWED_CONTENT_TYPES,
    }),
  });

  if (!create.ok) {
    const body = await responseText(create);
    if (!isBucketAlreadyPresent(create.status, body)) {
      throw new Error(`Private storage bucket setup failed (${create.status}): ${body.slice(0, 300)}`);
    }
  }

  // Enforce privacy even when the bucket pre-existed. Never rely on its old settings.
  const update = await fetch(`${supabaseUrl}/storage/v1/bucket/${STORAGE_BUCKET}`, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      public: false,
      file_size_limit: MAX_FILE_SIZE,
      allowed_mime_types: ALLOWED_CONTENT_TYPES,
    }),
  });
  if (!update.ok) {
    const body = await responseText(update);
    throw new Error(`Private storage bucket could not be secured (${update.status}): ${body.slice(0, 300)}`);
  }

  const verify = await fetch(`${supabaseUrl}/storage/v1/bucket/${STORAGE_BUCKET}`, {
    method: "GET",
    headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` },
  });
  if (!verify.ok) {
    const body = await responseText(verify);
    throw new Error(`Private storage bucket could not be verified (${verify.status}): ${body.slice(0, 300)}`);
  }
  const details = await verify.json() as { public?: boolean };
  if (details.public !== false) throw new Error("Private storage bucket verification failed: the media bucket must be private.");
}

function encodeStoragePath(key: string) {
  return key.split("/").map(encodeURIComponent).join("/");
}

function normalizeKey(relKey: string) {
  return relKey.replace(/^\/+/, "");
}

function appendHashSuffix(relKey: string) {
  const hash = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const lastDot = relKey.lastIndexOf(".");
  if (lastDot === -1) return `${relKey}_${hash}`;
  return `${relKey.slice(0, lastDot)}_${hash}${relKey.slice(lastDot)}`;
}

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
): Promise<{ key: string; url: string }> {
  const { supabaseUrl, serviceRoleKey } = getSupabaseStorageConfig();
  const key = appendHashSuffix(normalizeKey(relKey));
  const blob = typeof data === "string" ? Buffer.from(data) : Buffer.from(data);
  if (!blob.length || blob.length > MAX_FILE_SIZE) throw new Error("Uploads must be 2.5 MiB or smaller.");
  if (!ALLOWED_CONTENT_TYPES.includes(contentType)) throw new Error("This file type is not supported.");

  await ensurePrivateBucket(supabaseUrl, serviceRoleKey);
  const response = await fetch(`${supabaseUrl}/storage/v1/object/${STORAGE_BUCKET}/${encodeStoragePath(key)}`, {
    method: "POST",
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": contentType,
      "x-upsert": "false",
    },
    body: blob,
  });
  if (!response.ok) {
    const message = await responseText(response);
    throw new Error(`Private upload failed (${response.status}): ${message.slice(0, 300)}`);
  }
  return { key, url: `/private-media/${encodeURIComponent(key)}` };
}

export async function storageGetSignedUrl(relKey: string): Promise<string> {
  const { supabaseUrl, serviceRoleKey } = getSupabaseStorageConfig();
  const key = normalizeKey(relKey);
  const response = await fetch(`${supabaseUrl}/storage/v1/object/sign/${STORAGE_BUCKET}/${encodeStoragePath(key)}`, {
    method: "POST",
    headers: storageHeaders(serviceRoleKey),
    body: JSON.stringify({ expiresIn: 60 * 60 }),
  });
  if (!response.ok) {
    const message = await responseText(response);
    throw new Error(`Private download link failed (${response.status}): ${message.slice(0, 300)}`);
  }
  const result = await response.json() as { signedURL?: string };
  if (!result.signedURL) throw new Error("Storage did not return a signed download URL.");
  return result.signedURL.startsWith("http") ? result.signedURL : `${supabaseUrl}/storage/v1${result.signedURL.startsWith("/") ? "" : "/"}${result.signedURL}`;
}

export function isAllowedMediaContentType(contentType: string) {
  return ALLOWED_CONTENT_TYPES.includes(contentType);
}
