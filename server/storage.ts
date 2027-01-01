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
  return { supabaseUrl, serviceRoleKey };
}

function encodeStoragePath(key: string) {
  return key.split("/").map(encodeURIComponent).join("/");
}

async function ensurePrivateBucket(supabaseUrl: string, serviceRoleKey: string) {
  const response = await fetch(`${supabaseUrl}/storage/v1/bucket`, {
    method: "POST",
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      id: STORAGE_BUCKET,
      name: STORAGE_BUCKET,
      public: false,
      file_size_limit: MAX_FILE_SIZE,
      allowed_mime_types: ALLOWED_CONTENT_TYPES,
    }),
  });
  if (response.ok || response.status === 409) return;
  const message = await response.text().catch(() => response.statusText);
  throw new Error(`Private storage bucket setup failed (${response.status}): ${message.slice(0, 300)}`);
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
    const message = await response.text().catch(() => response.statusText);
    throw new Error(`Private upload failed (${response.status}): ${message.slice(0, 300)}`);
  }
  return { key, url: `/private-media/${encodeURIComponent(key)}` };
}

export async function storageGet(relKey: string): Promise<{ key: string; url: string }> {
  const key = normalizeKey(relKey);
  return { key, url: `/private-media/${encodeURIComponent(key)}` };
}

export async function storageGetSignedUrl(relKey: string): Promise<string> {
  const { supabaseUrl, serviceRoleKey } = getSupabaseStorageConfig();
  const key = normalizeKey(relKey);
  const response = await fetch(`${supabaseUrl}/storage/v1/object/sign/${STORAGE_BUCKET}/${encodeStoragePath(key)}`, {
    method: "POST",
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ expiresIn: 60 * 60 }),
  });
  if (!response.ok) {
    const message = await response.text().catch(() => response.statusText);
    throw new Error(`Private download link failed (${response.status}): ${message.slice(0, 300)}`);
  }
  const result = await response.json() as { signedURL?: string };
  if (!result.signedURL) throw new Error("Storage did not return a signed download URL.");
  return result.signedURL.startsWith("http") ? result.signedURL : `${supabaseUrl}/storage/v1${result.signedURL.startsWith("/") ? "" : "/"}${result.signedURL}`;
}
